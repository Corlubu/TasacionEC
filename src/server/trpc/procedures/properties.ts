import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import { protectedProcedure } from "../main";
import { db } from "~/server/db";
import { withSignedPhotoUrls } from "~/server/storage";
import { CONSENT_TEXT_VERSION } from "~/server/valuation/compliance";

// 🚨 MAGIA APLICADA: Helper mejorado para procesar campos numéricos
// Convierte strings vacíos a undefined (para evitar que Prisma guarde un 0 por error)
// y fuerza (coerce) los strings numéricos a números reales.
const optionalNumber = z.preprocess((val) => {
  if (val === "" || val === null || val === undefined) return undefined;
  const parsed = Number(val);
  if (isNaN(parsed)) return undefined;
  return parsed;
}, z.number().optional());

/**
 * Campos normativos de la fase 4: certificado del Registro de la Propiedad,
 * peligro sísmico NEC-15 y consentimiento LOPDP del titular de los datos.
 */
const complianceFields = {
  registryCertificateNumber: z.string().trim().max(100).optional(),
  registryCertificateDate: z.string().optional(),
  registryOffice: z.string().trim().max(200).optional(),
  liensDetails: z.string().trim().max(5000).optional(),
  necSeismicZone: z.enum(["I", "II", "III", "IV", "V", "VI"]).or(z.literal("")).optional(),
  necSoilType: z.enum(["A", "B", "C", "D", "E", "F"]).or(z.literal("")).optional(),
  dataConsentGiven: z.boolean().optional(),
  dataConsentBy: z.string().trim().max(200).optional(),
  dataConsentMethod: z.enum(["WRITTEN", "DIGITAL", "BANK_FORM"]).or(z.literal("")).optional(),
};

type ComplianceInput = {
  registryCertificateNumber?: string;
  registryCertificateDate?: string;
  registryOffice?: string;
  liensDetails?: string;
  necSeismicZone?: string;
  necSoilType?: string;
  dataConsentGiven?: boolean;
  dataConsentBy?: string;
  dataConsentMethod?: string;
};

const blankToNull = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);

function parseOptionalDate(v: string | undefined): Date | null | undefined {
  if (v === undefined) return undefined;
  if (!v.trim()) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Fecha inválida: ${v}` });
  }
  return d;
}

/** Campos del inmueble (solo los enviados, para no borrar en una edición parcial). */
function propertyComplianceData(c: ComplianceInput) {
  const data = {
    registryCertificateNumber: blankToNull(c.registryCertificateNumber),
    registryCertificateDate: parseOptionalDate(c.registryCertificateDate),
    registryOffice: blankToNull(c.registryOffice),
    liensDetails: blankToNull(c.liensDetails),
    necSeismicZone: blankToNull(c.necSeismicZone),
    necSoilType: blankToNull(c.necSoilType),
  };
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
}

/**
 * Consentimiento: la fecha se fija al registrarlo por primera vez y se
 * conserva en ediciones posteriores; retirarlo borra la constancia.
 */
function consentData(c: ComplianceInput, previouslyGiven: boolean, now = new Date()) {
  if (c.dataConsentGiven === undefined) return {};
  if (!c.dataConsentGiven) {
    // El formulario siempre envía la casilla: sin consentimiento previo no
    // hay nada que retirar (y no se crea una solicitud vacía).
    if (!previouslyGiven) return {};
    return {
      dataConsentGiven: false,
      dataConsentAt: null,
      dataConsentBy: null,
      dataConsentMethod: null,
      dataConsentVersion: null,
    };
  }
  if (!c.dataConsentBy?.trim()) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Indica quién otorgó el consentimiento para el tratamiento de datos personales.",
    });
  }
  return {
    dataConsentGiven: true,
    dataConsentBy: c.dataConsentBy.trim(),
    dataConsentMethod: c.dataConsentMethod || null,
    ...(previouslyGiven ? {} : { dataConsentAt: now, dataConsentVersion: CONSENT_TEXT_VERSION }),
  };
}

export const createProperty = protectedProcedure
  .input(
    z.object({
      // Basic Information
      address: z.string(),
      city: z.string(),
      state: z.string(),
      zipCode: z.string().optional(),
      type: z.enum(["HOUSE", "APARTMENT", "COMMERCIAL", "LAND", "INDUSTRIAL"]),
      latitude: z.coerce.number(), // 👈 Actualizado a coerce
      longitude: z.coerce.number(), // 👈 Actualizado a coerce

      // Areas - using optionalNumber to handle NaN and empty strings
      landArea: optionalNumber,
      builtArea: optionalNumber,
      areaAccordingToDeed: optionalNumber,
      areaOnSite: optionalNumber,

      // Physical Characteristics
      bedrooms: optionalNumber,
      bathrooms: optionalNumber,
      floors: optionalNumber,
      yearBuilt: optionalNumber,
      frontageWidth: optionalNumber,
      topography: z.string().optional(),
      occupancyStatus: z.string().optional(),
      zoning: z.string().optional(),
      parking: optionalNumber,
      amenities: z.array(z.string()).optional(),

      // ========== SBS COMPLIANCE FIELDS (Anexo 1) ==========
      propertyRegime: z
        .enum(["PRIVATE", "PUBLIC", "COMMUNAL", "HORIZONTAL_PROPERTY"])
        .optional(),
      inspectionDate: z.coerce.date().optional(),
      personPresentAtInspection: z.string().optional(),
      saturationIndex: optionalNumber,
      socioeconomicLevel: z
        .enum(["HIGH", "MEDIUM_HIGH", "MEDIUM", "MEDIUM_LOW", "LOW"])
        .optional(),
      cos: optionalNumber,
      cus: optionalNumber,
      easementsAndRestrictions: z.string().optional(),
      panoramicCharacteristics: z.string().optional(),
      rentableUnits: optionalNumber,
      aliquotPercentage: optionalNumber,
      roofCondition: z.string().optional(),
      fenceCondition: z.string().optional(),
      ceilingCondition: z.string().optional(),
      stairsCondition: z.string().optional(),
      numberOfFacades: optionalNumber,
      hasMaintenanceLogs: z.boolean().optional(),
      maintenanceNotes: z.string().optional(),

      // Boundaries
      northBoundaryLength: optionalNumber,
      northBoundaryAdjacent: z.string().optional(),
      southBoundaryLength: optionalNumber,
      southBoundaryAdjacent: z.string().optional(),
      eastBoundaryLength: optionalNumber,
      eastBoundaryAdjacent: z.string().optional(),
      westBoundaryLength: optionalNumber,
      westBoundaryAdjacent: z.string().optional(),

      // Environment and Services
      zoneClassification: z
        .enum([
          "RESIDENTIAL",
          "COMMERCIAL",
          "MIXED_USE",
          "INDUSTRIAL",
          "AGRICULTURAL",
          "INSTITUTIONAL",
        ])
        .optional(),
      urbanConsolidation: z
        .enum(["CONSOLIDATED", "IN_CONSOLIDATION", "INCIPIENT", "RURAL"])
        .optional(),
      populationDensity: z
        .enum(["HIGH", "MEDIUM", "LOW", "VERY_LOW"])
        .optional(),
      roadType: z
        .enum(["ASPHALT", "CONCRETE", "PAVING_STONES", "DIRT", "GRAVEL"])
        .optional(),
      roadCondition: z.string().optional(),
      sidewalkAvailable: z.boolean().optional(),
      hasPotableWater: z.boolean().optional(),
      hasStormDrainage: z.boolean().optional(),
      hasSanitarySewer: z.boolean().optional(),
      hasElectricityAerial: z.boolean().optional(),
      hasElectricityUnderground: z.boolean().optional(),
      hasTelephone: z.boolean().optional(),
      hasInternet: z.boolean().optional(),
      hasStreetLighting: z.boolean().optional(),
      hasGarbageCollection: z.boolean().optional(),

      // ========== CAMPOS DE SOLICITUD (ValuationRequest) ==========
      financialInstitution: z.string().optional(),
      branchOffice: z.string().optional(),
      creditOfficer: z.string().optional(),
      clientName: z.string().optional(),
      clientId: z.string().optional(),
      clientPhone: z.string().optional(),
      clientEmail: z.string().optional(),
      legalOwnerName: z.string().optional(),
      legalOwnerId: z.string().optional(),
      purpose: z
        .enum([
          "MORTGAGE_LOAN",
          "PURCHASE_SALE",
          "INSURANCE",
          "LEGAL_LITIGATION",
          "INHERITANCE",
          "ASSET_VALUATION",
          "OTHER",
        ])
        .optional(),
      purposeDescription: z.string().optional(),
      valuationObject: z
        .enum([
          "MARKET_VALUE",
          "LIQUIDATION_VALUE",
          "RESCUE_VALUE",
          "SCRAP_VALUE",
        ])
        .optional(),
      requestedLoanAmount: optionalNumber,
      loanTerm: optionalNumber,
      requiredDate: z.string().optional(),

      // Technical Specifications
      foundationType: z
        .enum([
          "ISOLATED_FOOTINGS",
          "CONTINUOUS_FOOTINGS",
          "SLAB_ON_GRADE",
          "PILES",
          "DEEP_FOUNDATION",
          "NONE",
        ])
        .optional(),
      foundationDescription: z.string().optional(),
      structureType: z
        .enum([
          "REINFORCED_CONCRETE",
          "STEEL",
          "WOOD",
          "MASONRY",
          "MIXED",
          "NONE",
        ])
        .optional(),
      structureDescription: z.string().optional(),
      masonryType: z
        .enum([
          "BRICK",
          "CONCRETE_BLOCK",
          "ADOBE",
          "BAHAREQUE",
          "PREFABRICATED_PANELS",
          "NONE",
        ])
        .optional(),
      masonryDescription: z.string().optional(),
      floorType: z
        .enum([
          "REINFORCED_CONCRETE_SLAB",
          "STEEL_BEAMS",
          "WOOD_JOISTS",
          "NONE",
        ])
        .optional(),
      floorDescription: z.string().optional(),
      exteriorCoating: z
        .enum([
          "CERAMIC",
          "PORCELAIN",
          "NATURAL_STONE",
          "PAINT",
          "PLASTER",
          "STUCCO",
          "WALLPAPER",
          "WOOD_PANELING",
          "NONE",
        ])
        .optional(),
      interiorCoating: z
        .enum([
          "CERAMIC",
          "PORCELAIN",
          "NATURAL_STONE",
          "PAINT",
          "PLASTER",
          "STUCCO",
          "WALLPAPER",
          "WOOD_PANELING",
          "NONE",
        ])
        .optional(),
      coatingDescription: z.string().optional(),
      carpentryType: z
        .enum(["WOOD", "ALUMINUM", "PVC", "METAL", "NONE"])
        .optional(),
      carpentryDescription: z.string().optional(),
      locksmithType: z.string().optional(),
      locksmithDescription: z.string().optional(),
      glazingType: z
        .enum([
          "CLEAR_GLASS",
          "TEMPERED_GLASS",
          "LAMINATED_GLASS",
          "DOUBLE_GLAZED",
          "NONE",
        ])
        .optional(),
      glazingDescription: z.string().optional(),
      plumbingType: z
        .enum(["PVC", "COPPER", "GALVANIZED_STEEL", "PEX", "NONE"])
        .optional(),
      plumbingDescription: z.string().optional(),
      electricalType: z
        .enum([
          "CONDUIT",
          "ARMORED_CABLE",
          "NON_METALLIC_CABLE",
          "EXPOSED",
          "NONE",
        ])
        .optional(),
      electricalDescription: z.string().optional(),
      electricalCapacity: z.string().optional(),

      // Construction Details
      roofMaterial: z.string().optional(),
      wallMaterial: z.string().optional(),
      floorMaterial: z.string().optional(),
      conservationState: z
        .enum(["EXCELLENT", "GOOD", "REGULAR", "POOR", "VERY_POOR"])
        .optional(),

      // Legal Information
      legalOwner: z.string().optional(),
      cadastralNumber: z.string().optional(),
      registrationNumber: z.string().optional(),
      hasLiens: z.boolean().optional(),
      hasEncumbrances: z.boolean().optional(),
      ...complianceFields,
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const {
      financialInstitution,
      branchOffice,
      creditOfficer,
      clientName,
      clientId,
      clientPhone,
      clientEmail,
      legalOwnerName,
      legalOwnerId,
      purpose,
      purposeDescription,
      valuationObject,
      requestedLoanAmount,
      loanTerm,
      requiredDate,
      registryCertificateNumber,
      registryCertificateDate,
      registryOffice,
      liensDetails,
      necSeismicZone,
      necSoilType,
      dataConsentGiven,
      dataConsentBy,
      dataConsentMethod,
      ...propertyData
    } = input;
    const compliance = {
      registryCertificateNumber,
      registryCertificateDate,
      registryOffice,
      liensDetails,
      necSeismicZone,
      necSoilType,
      dataConsentGiven,
      dataConsentBy,
      dataConsentMethod,
    };

    // `purpose` es obligatorio en la solicitud: antes se intentaba crearla
    // sin él y Prisma fallaba con un error 500.
    if ((financialInstitution || clientName || dataConsentGiven) && !purpose) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Indica el propósito del avalúo para registrar los datos de la solicitud.",
      });
    }

    const property = await db.property.create({
      data: {
        ...propertyData,
        ...propertyComplianceData(compliance),
        userId,
        status: "DRAFT",
        valuationRequest:
          purpose
            ? {
                create: {
                  financialInstitution,
                  branchOffice,
                  creditOfficer,
                  clientName,
                  clientId,
                  clientPhone,
                  clientEmail,
                  legalOwnerName,
                  legalOwnerId,
                  purpose,
                  purposeDescription,
                  valuationObject,
                  requestedLoanAmount,
                  loanTerm,
                  requiredDate: requiredDate
                    ? new Date(requiredDate)
                    : undefined,
                  ...consentData(compliance, false),
                },
              }
            : undefined,
      },
    });

    await db.auditLog.create({
      data: {
        userId,
        action: "PROPERTY_CREATED",
        entity: "Property",
        entityId: property.id,
        propertyId: property.id,
        metadata: JSON.stringify({ address: input.address }),
      },
    });

    return property;
  });

export const getProperties = protectedProcedure
  .input(
    z.object({
      status: z
        .enum([
          "DRAFT",
          "IN_PROGRESS",
          "PENDING_REVIEW",
          "COMPLETED",
          "ARCHIVED",
        ])
        .optional(),
      limit: z.number().default(20),
      offset: z.number().default(0),
    }),
  )
  .query(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const where: Prisma.PropertyWhereInput = { userId };
    if (input.status) {
      where.status = input.status;
    }

    const [properties, total] = await Promise.all([
      db.property.findMany({
        where,
        include: {
          _count: {
            select: {
              photos: true,
              valuationReports: true,
            },
          },
          // La página de costos resume las obras adicionales de cada inmueble.
          additionalWorks: true,
        },
        orderBy: { createdAt: "desc" },
        take: input.limit,
        skip: input.offset,
      }),
      db.property.count({ where }),
    ]);

    return { properties, total };
  });

export const getProperty = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
    }),
  )
  .query(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const property = await db.property.findUnique({
      where: { id: input.propertyId },
      include: {
        valuationRequest: true,
        photos: {
          orderBy: { createdAt: "desc" },
        },
        comparables: {
          orderBy: { distance: "asc" },
          take: 5,
        },
        valuationReports: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        riskAssessments: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        additionalWorks: {
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!property) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Property not found",
      });
    }

    if (property.userId !== userId) {
      const user = await db.user.findUnique({ where: { id: userId } });
      if (user?.role !== "ADMIN" && user?.role !== "SUPERVISOR") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You don't have permission to access this property",
        });
      }
    }

    // Bucket privado: las fotos se entregan con URLs firmadas temporales.
    return { ...property, photos: await withSignedPhotoUrls(property.photos) };
  });

export const getPropertyStats = protectedProcedure
  .input(
    z.object({
    }),
  )
  .query(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const [
      totalProperties,
      inProgress,
      completed,
      recentProperties,
      totalReports,
    ] = await Promise.all([
      db.property.count({ where: { userId } }),
      db.property.count({ where: { userId, status: "IN_PROGRESS" } }),
      db.property.count({ where: { userId, status: "COMPLETED" } }),
      db.property.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 5,
        include: {
          _count: {
            select: { photos: true },
          },
        },
      }),
      db.valuationReport.count({
        where: {
          userId,
          status: "APPROVED",
        },
      }),
    ]);

    return {
      totalProperties,
      inProgress,
      completed,
      totalReports,
      recentProperties,
    };
  });

export const updateProperty = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
      // Basic Information
      address: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      zipCode: z.string().optional(),
      type: z
        .enum(["HOUSE", "APARTMENT", "COMMERCIAL", "LAND", "INDUSTRIAL"])
        .optional(),

      // 👈 Agregamos latitude y longitude que faltaban aquí
      latitude: z.coerce.number().optional(),
      longitude: z.coerce.number().optional(),

      // Areas
      landArea: optionalNumber,
      builtArea: optionalNumber,
      areaAccordingToDeed: optionalNumber,
      areaOnSite: optionalNumber,

      // Physical Characteristics
      bedrooms: optionalNumber,
      bathrooms: optionalNumber,
      floors: optionalNumber,
      yearBuilt: optionalNumber,
      frontageWidth: optionalNumber,
      topography: z.string().optional(),
      occupancyStatus: z.string().optional(),
      zoning: z.string().optional(),
      parking: optionalNumber,
      amenities: z.array(z.string()).optional(),

      // ========== SBS COMPLIANCE FIELDS (Anexo 1) ==========
      propertyRegime: z
        .enum(["PRIVATE", "PUBLIC", "COMMUNAL", "HORIZONTAL_PROPERTY"])
        .optional(),
      inspectionDate: z.coerce.date().optional(),
      personPresentAtInspection: z.string().optional(),
      saturationIndex: optionalNumber,
      socioeconomicLevel: z
        .enum(["HIGH", "MEDIUM_HIGH", "MEDIUM", "MEDIUM_LOW", "LOW"])
        .optional(),
      cos: optionalNumber,
      cus: optionalNumber,
      easementsAndRestrictions: z.string().optional(),
      panoramicCharacteristics: z.string().optional(),
      rentableUnits: optionalNumber,
      aliquotPercentage: optionalNumber,
      roofCondition: z.string().optional(),
      fenceCondition: z.string().optional(),
      ceilingCondition: z.string().optional(),
      stairsCondition: z.string().optional(),
      numberOfFacades: optionalNumber,
      hasMaintenanceLogs: z.boolean().optional(),
      maintenanceNotes: z.string().optional(),

      // Boundaries
      northBoundaryLength: optionalNumber,
      northBoundaryAdjacent: z.string().optional(),
      southBoundaryLength: optionalNumber,
      southBoundaryAdjacent: z.string().optional(),
      eastBoundaryLength: optionalNumber,
      eastBoundaryAdjacent: z.string().optional(),
      westBoundaryLength: optionalNumber,
      westBoundaryAdjacent: z.string().optional(),

      // Environment and Services
      zoneClassification: z
        .enum([
          "RESIDENTIAL",
          "COMMERCIAL",
          "MIXED_USE",
          "INDUSTRIAL",
          "AGRICULTURAL",
          "INSTITUTIONAL",
        ])
        .optional(),
      urbanConsolidation: z
        .enum(["CONSOLIDATED", "IN_CONSOLIDATION", "INCIPIENT", "RURAL"])
        .optional(),
      populationDensity: z
        .enum(["HIGH", "MEDIUM", "LOW", "VERY_LOW"])
        .optional(),
      roadType: z
        .enum(["ASPHALT", "CONCRETE", "PAVING_STONES", "DIRT", "GRAVEL"])
        .optional(),
      roadCondition: z.string().optional(),
      sidewalkAvailable: z.boolean().optional(),
      hasPotableWater: z.boolean().optional(),
      hasStormDrainage: z.boolean().optional(),
      hasSanitarySewer: z.boolean().optional(),
      hasElectricityAerial: z.boolean().optional(),
      hasElectricityUnderground: z.boolean().optional(),
      hasTelephone: z.boolean().optional(),
      hasInternet: z.boolean().optional(),
      hasStreetLighting: z.boolean().optional(),
      hasGarbageCollection: z.boolean().optional(),

      // ========== CAMPOS DE SOLICITUD (ValuationRequest) ==========
      financialInstitution: z.string().optional(),
      branchOffice: z.string().optional(),
      creditOfficer: z.string().optional(),
      clientName: z.string().optional(),
      clientId: z.string().optional(),
      clientPhone: z.string().optional(),
      clientEmail: z.string().optional(),
      legalOwnerName: z.string().optional(),
      legalOwnerId: z.string().optional(),
      purpose: z
        .enum([
          "MORTGAGE_LOAN",
          "PURCHASE_SALE",
          "INSURANCE",
          "LEGAL_LITIGATION",
          "INHERITANCE",
          "ASSET_VALUATION",
          "OTHER",
        ])
        .optional(),
      purposeDescription: z.string().optional(),
      valuationObject: z
        .enum([
          "MARKET_VALUE",
          "LIQUIDATION_VALUE",
          "RESCUE_VALUE",
          "SCRAP_VALUE",
        ])
        .optional(),
      requestedLoanAmount: optionalNumber,
      loanTerm: optionalNumber,
      requiredDate: z.string().optional(),

      // Technical Specifications
      foundationType: z
        .enum([
          "ISOLATED_FOOTINGS",
          "CONTINUOUS_FOOTINGS",
          "SLAB_ON_GRADE",
          "PILES",
          "DEEP_FOUNDATION",
          "NONE",
        ])
        .optional(),
      foundationDescription: z.string().optional(),
      structureType: z
        .enum([
          "REINFORCED_CONCRETE",
          "STEEL",
          "WOOD",
          "MASONRY",
          "MIXED",
          "NONE",
        ])
        .optional(),
      structureDescription: z.string().optional(),
      masonryType: z
        .enum([
          "BRICK",
          "CONCRETE_BLOCK",
          "ADOBE",
          "BAHAREQUE",
          "PREFABRICATED_PANELS",
          "NONE",
        ])
        .optional(),
      masonryDescription: z.string().optional(),
      floorType: z
        .enum([
          "REINFORCED_CONCRETE_SLAB",
          "STEEL_BEAMS",
          "WOOD_JOISTS",
          "NONE",
        ])
        .optional(),
      floorDescription: z.string().optional(),
      exteriorCoating: z
        .enum([
          "CERAMIC",
          "PORCELAIN",
          "NATURAL_STONE",
          "PAINT",
          "PLASTER",
          "STUCCO",
          "WALLPAPER",
          "WOOD_PANELING",
          "NONE",
        ])
        .optional(),
      interiorCoating: z
        .enum([
          "CERAMIC",
          "PORCELAIN",
          "NATURAL_STONE",
          "PAINT",
          "PLASTER",
          "STUCCO",
          "WALLPAPER",
          "WOOD_PANELING",
          "NONE",
        ])
        .optional(),
      coatingDescription: z.string().optional(),
      carpentryType: z
        .enum(["WOOD", "ALUMINUM", "PVC", "METAL", "NONE"])
        .optional(),
      carpentryDescription: z.string().optional(),
      locksmithType: z.string().optional(),
      locksmithDescription: z.string().optional(),
      glazingType: z
        .enum([
          "CLEAR_GLASS",
          "TEMPERED_GLASS",
          "LAMINATED_GLASS",
          "DOUBLE_GLAZED",
          "NONE",
        ])
        .optional(),
      glazingDescription: z.string().optional(),
      plumbingType: z
        .enum(["PVC", "COPPER", "GALVANIZED_STEEL", "PEX", "NONE"])
        .optional(),
      plumbingDescription: z.string().optional(),
      electricalType: z
        .enum([
          "CONDUIT",
          "ARMORED_CABLE",
          "NON_METALLIC_CABLE",
          "EXPOSED",
          "NONE",
        ])
        .optional(),
      electricalDescription: z.string().optional(),
      electricalCapacity: z.string().optional(),

      // Construction Details
      roofMaterial: z.string().optional(),
      wallMaterial: z.string().optional(),
      floorMaterial: z.string().optional(),
      conservationState: z
        .enum(["EXCELLENT", "GOOD", "REGULAR", "POOR", "VERY_POOR"])
        .optional(),

      // Legal Information
      legalOwner: z.string().optional(),
      cadastralNumber: z.string().optional(),
      registrationNumber: z.string().optional(),
      hasLiens: z.boolean().optional(),
      hasEncumbrances: z.boolean().optional(),
      ...complianceFields,

      status: z.string().optional(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const existingProperty = await db.property.findUnique({
      where: { id: input.propertyId },
      include: { valuationRequest: { select: { id: true, dataConsentGiven: true } } },
    });

    if (!existingProperty) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Property not found",
      });
    }

    if (existingProperty.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "You don't have permission to edit this property",
      });
    }

    if (existingProperty.status !== "DRAFT") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Only properties in DRAFT status can be edited",
      });
    }

    const {
      propertyId,
      financialInstitution,
      branchOffice,
      creditOfficer,
      clientName,
      clientId,
      clientPhone,
      clientEmail,
      legalOwnerName,
      legalOwnerId,
      purpose,
      purposeDescription,
      valuationObject,
      requestedLoanAmount,
      loanTerm,
      requiredDate,
      registryCertificateNumber,
      registryCertificateDate,
      registryOffice,
      liensDetails,
      necSeismicZone,
      necSoilType,
      dataConsentGiven,
      dataConsentBy,
      dataConsentMethod,
      ...updateData
    } = input;
    const compliance = {
      registryCertificateNumber,
      registryCertificateDate,
      registryOffice,
      liensDetails,
      necSeismicZone,
      necSoilType,
      dataConsentGiven,
      dataConsentBy,
      dataConsentMethod,
    };

    const cleanedUpdateData = {
      ...Object.fromEntries(
        Object.entries(updateData).filter(([_, v]) => v !== undefined),
      ),
      ...propertyComplianceData(compliance),
    };

    const rawRequestData = {
      financialInstitution,
      branchOffice,
      creditOfficer,
      clientName,
      clientId,
      clientPhone,
      clientEmail,
      legalOwnerName,
      legalOwnerId,
      purpose,
      purposeDescription,
      valuationObject,
      requestedLoanAmount,
      loanTerm,
      requiredDate: requiredDate ? new Date(requiredDate) : undefined,
      ...consentData(
        compliance,
        existingProperty.valuationRequest?.dataConsentGiven ?? false,
      ),
    };

    const requestData = Object.fromEntries(
      Object.entries(rawRequestData).filter(([_, v]) => v !== undefined),
    ) as Prisma.ValuationRequestUpdateWithoutPropertyInput;

    const hasRequestData = Object.keys(requestData).length > 0;

    // Crear la solicitud exige el propósito (campo obligatorio).
    if (hasRequestData && !existingProperty.valuationRequest && !purpose) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Indica el propósito del avalúo para registrar los datos de la solicitud.",
      });
    }

    const property = await db.property.update({
      where: { id: input.propertyId },
      data: {
        ...cleanedUpdateData,
        // Si la solicitud existe se actualiza solo lo enviado; si no, se crea
        // (con propósito, ya validado). Un upsert exigía el propósito aun al
        // actualizar y fallaba con un 500 si no se reenviaba.
        ...(hasRequestData
          ? {
              valuationRequest: existingProperty.valuationRequest
                ? { update: requestData }
                : {
                    create: {
                      ...requestData,
                      purpose: purpose!,
                    } as Prisma.ValuationRequestCreateWithoutPropertyInput,
                  },
            }
          : {}),
      },
    });

    await db.auditLog.create({
      data: {
        userId,
        action: "PROPERTY_UPDATED",
        entity: "Property",
        entityId: property.id,
        propertyId: property.id,
        metadata: JSON.stringify(cleanedUpdateData),
      },
    });

    return property;
  });

export const deleteProperty = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const property = await db.property.findUnique({
      where: { id: input.propertyId },
    });

    if (!property) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Property not found",
      });
    }

    if (property.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "You don't have permission to delete this property",
      });
    }

    if (property.status !== "DRAFT") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Only properties in DRAFT status can be deleted",
      });
    }

    await db.property.delete({
      where: { id: input.propertyId },
    });

    await db.auditLog.create({
      data: {
        userId,
        action: "PROPERTY_DELETED",
        entity: "Property",
        entityId: property.id,
        metadata: JSON.stringify({ address: property.address }),
      },
    });

    return { success: true };
  });

export const importProperties = protectedProcedure
  .input(
    z.object({
      properties: z.array(
        z.object({
          // Basic Information
          address: z.string(),
          city: z.string(),
          state: z.string(),
          zipCode: z.string().optional(),
          type: z.enum([
            "HOUSE",
            "APARTMENT",
            "COMMERCIAL",
            "LAND",
            "INDUSTRIAL",
          ]),
          latitude: z.coerce.number(), // 👈 Actualizado a coerce
          longitude: z.coerce.number(), // 👈 Actualizado a coerce

          // Areas
          landArea: optionalNumber,
          builtArea: optionalNumber,
          areaAccordingToDeed: optionalNumber,
          areaOnSite: optionalNumber,

          // Physical Characteristics
          bedrooms: optionalNumber,
          bathrooms: optionalNumber,
          floors: optionalNumber,
          yearBuilt: optionalNumber,
          frontageWidth: optionalNumber,
          topography: z.string().optional(),
          occupancyStatus: z.string().optional(),
          zoning: z.string().optional(),
          parking: optionalNumber,
          amenities: z.array(z.string()).optional(),

          // Boundaries
          northBoundaryLength: optionalNumber,
          northBoundaryAdjacent: z.string().optional(),
          southBoundaryLength: optionalNumber,
          southBoundaryAdjacent: z.string().optional(),
          eastBoundaryLength: optionalNumber,
          eastBoundaryAdjacent: z.string().optional(),
          westBoundaryLength: optionalNumber,
          westBoundaryAdjacent: z.string().optional(),

          // Environment and Services
          zoneClassification: z
            .enum([
              "RESIDENTIAL",
              "COMMERCIAL",
              "MIXED_USE",
              "INDUSTRIAL",
              "AGRICULTURAL",
              "INSTITUTIONAL",
            ])
            .optional(),
          urbanConsolidation: z
            .enum(["CONSOLIDATED", "IN_CONSOLIDATION", "INCIPIENT", "RURAL"])
            .optional(),
          populationDensity: z
            .enum(["HIGH", "MEDIUM", "LOW", "VERY_LOW"])
            .optional(),
          roadType: z
            .enum(["ASPHALT", "CONCRETE", "PAVING_STONES", "DIRT", "GRAVEL"])
            .optional(),
          roadCondition: z.string().optional(),
          sidewalkAvailable: z.boolean().optional(),
          hasPotableWater: z.boolean().optional(),
          hasStormDrainage: z.boolean().optional(),
          hasSanitarySewer: z.boolean().optional(),
          hasElectricityAerial: z.boolean().optional(),
          hasElectricityUnderground: z.boolean().optional(),
          hasTelephone: z.boolean().optional(),
          hasInternet: z.boolean().optional(),
          hasStreetLighting: z.boolean().optional(),
          hasGarbageCollection: z.boolean().optional(),

          // Technical Specifications
          foundationType: z
            .enum([
              "ISOLATED_FOOTINGS",
              "CONTINUOUS_FOOTINGS",
              "SLAB_ON_GRADE",
              "PILES",
              "DEEP_FOUNDATION",
              "NONE",
            ])
            .optional(),
          foundationDescription: z.string().optional(),
          structureType: z
            .enum([
              "REINFORCED_CONCRETE",
              "STEEL",
              "WOOD",
              "MASONRY",
              "MIXED",
              "NONE",
            ])
            .optional(),
          structureDescription: z.string().optional(),
          masonryType: z
            .enum([
              "BRICK",
              "CONCRETE_BLOCK",
              "ADOBE",
              "BAHAREQUE",
              "PREFABRICATED_PANELS",
              "NONE",
            ])
            .optional(),
          masonryDescription: z.string().optional(),
          floorType: z
            .enum([
              "REINFORCED_CONCRETE_SLAB",
              "STEEL_BEAMS",
              "WOOD_JOISTS",
              "NONE",
            ])
            .optional(),
          floorDescription: z.string().optional(),
          exteriorCoating: z
            .enum([
              "CERAMIC",
              "PORCELAIN",
              "NATURAL_STONE",
              "PAINT",
              "PLASTER",
              "STUCCO",
              "WALLPAPER",
              "WOOD_PANELING",
              "NONE",
            ])
            .optional(),
          interiorCoating: z
            .enum([
              "CERAMIC",
              "PORCELAIN",
              "NATURAL_STONE",
              "PAINT",
              "PLASTER",
              "STUCCO",
              "WALLPAPER",
              "WOOD_PANELING",
              "NONE",
            ])
            .optional(),
          coatingDescription: z.string().optional(),
          carpentryType: z
            .enum(["WOOD", "ALUMINUM", "PVC", "METAL", "NONE"])
            .optional(),
          carpentryDescription: z.string().optional(),
          locksmithType: z.string().optional(),
          locksmithDescription: z.string().optional(),
          glazingType: z
            .enum([
              "CLEAR_GLASS",
              "TEMPERED_GLASS",
              "LAMINATED_GLASS",
              "DOUBLE_GLAZED",
              "NONE",
            ])
            .optional(),
          glazingDescription: z.string().optional(),
          plumbingType: z
            .enum(["PVC", "COPPER", "GALVANIZED_STEEL", "PEX", "NONE"])
            .optional(),
          plumbingDescription: z.string().optional(),
          electricalType: z
            .enum([
              "CONDUIT",
              "ARMORED_CABLE",
              "NON_METALLIC_CABLE",
              "EXPOSED",
              "NONE",
            ])
            .optional(),
          electricalDescription: z.string().optional(),
          electricalCapacity: z.string().optional(),

          // Construction Details
          roofMaterial: z.string().optional(),
          wallMaterial: z.string().optional(),
          floorMaterial: z.string().optional(),
          conservationState: z
            .enum(["EXCELLENT", "GOOD", "REGULAR", "POOR", "VERY_POOR"])
            .optional(),

          // Legal Information
          legalOwner: z.string().optional(),
          cadastralNumber: z.string().optional(),
          registrationNumber: z.string().optional(),
          hasLiens: z.boolean().optional(),
          hasEncumbrances: z.boolean().optional(),

          existingPropertyId: optionalNumber,
        }),
      ),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const results = {
      created: 0,
      updated: 0,
      failed: 0,
      errors: [] as { index: number; error: string; address: string }[],
    };

    for (const [i, propertyData] of input.properties.entries()) {
      try {
        if (propertyData.existingPropertyId) {
          const existing = await db.property.findUnique({
            where: { id: propertyData.existingPropertyId },
          });

          if (!existing) {
            results.failed++;
            results.errors.push({
              index: i,
              error: "Property not found",
              address: propertyData.address,
            });
            continue;
          }

          if (existing.userId !== userId) {
            results.failed++;
            results.errors.push({
              index: i,
              error: "Access denied",
              address: propertyData.address,
            });
            continue;
          }

          if (existing.status !== "DRAFT") {
            results.failed++;
            results.errors.push({
              index: i,
              error: "Only DRAFT properties can be updated",
              address: propertyData.address,
            });
            continue;
          }

          const { existingPropertyId, ...updateData } = propertyData;
          await db.property.update({
            where: { id: propertyData.existingPropertyId },
            data: updateData,
          });

          results.updated++;
        } else {
          const { existingPropertyId, ...createData } = propertyData;
          await db.property.create({
            data: {
              ...createData,
              userId,
              status: "DRAFT",
            },
          });

          results.created++;
        }
      } catch (error) {
        results.failed++;
        results.errors.push({
          index: i,
          error: error instanceof Error ? error.message : "Unknown error",
          address: propertyData.address,
        });
      }
    }

    await db.auditLog.create({
      data: {
        userId,
        action: "PROPERTIES_IMPORTED",
        entity: "Property",
        entityId: 0,
        metadata: JSON.stringify(results),
      },
    });

    return results;
  });
