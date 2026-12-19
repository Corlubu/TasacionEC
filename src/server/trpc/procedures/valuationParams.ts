import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { ConstructionQuality, PropertyType } from "@prisma/client";
import { protectedProcedure, roleProcedure, isReviewer } from "../main";
import { db } from "~/server/db";
import {
  activeAt,
  findConstructionRate,
  listLandZonesForCity,
  previewInputSchema,
  propertyValuationInclude,
  resolveValuation,
} from "~/server/valuation/resolve";
import { determineTotalUsefulLife } from "~/server/valuation/depreciation";
import { marketApproach, subjectReferenceArea } from "~/server/valuation/engine";

const adminProcedure = roleProcedure("ADMIN");

const optionalCity = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((c) => (c ? c : null));

async function audit(userId: number, action: string, entity: string, entityId: number, metadata: unknown) {
  await db.auditLog.create({
    data: { userId, action, entity, entityId, metadata: JSON.stringify(metadata) },
  });
}

// ---------------------------------------------------------------------------
// Tablas paramétricas (lectura: cualquier usuario; escritura: ADMIN)
// ---------------------------------------------------------------------------

export const listValuationTables = protectedProcedure
  .input(z.object({ includeHistory: z.boolean().default(false) }).optional())
  .query(async ({ input }) => {
    const now = new Date();
    const where = input?.includeHistory ? {} : activeAt(now);
    const [constructionRates, landZones] = await Promise.all([
      db.constructionCostRate.findMany({
        where,
        orderBy: [{ propertyType: "asc" }, { quality: "asc" }, { city: "asc" }, { validFrom: "desc" }],
      }),
      db.landValueZone.findMany({
        where,
        orderBy: [{ city: "asc" }, { sector: "asc" }, { validFrom: "desc" }],
      }),
    ]);
    const isActive = (r: { validFrom: Date; validTo: Date | null }) =>
      r.validFrom <= now && (!r.validTo || r.validTo > now);
    return {
      constructionRates: constructionRates.map((r) => ({ ...r, active: isActive(r) })),
      landZones: landZones.map((z) => ({ ...z, active: isActive(z) })),
    };
  });

export const createConstructionRate = adminProcedure
  .input(
    z.object({
      propertyType: z.nativeEnum(PropertyType),
      quality: z.nativeEnum(ConstructionQuality),
      city: optionalCity,
      costPerM2: z.number().positive().max(20000),
      source: z.string().trim().min(5, "Indica la fuente (al menos 5 caracteres)."),
      notes: z.string().trim().max(2000).optional(),
      /** Si se indica, la tarifa vigente equivalente se cierra (reemplazo). */
      replacesId: z.number().optional(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const now = new Date();
    const { replacesId, ...data } = input;
    // Una sola tarifa vigente por tipo + calidad + ciudad.
    const current = await db.constructionCostRate.findMany({
      where: {
        propertyType: data.propertyType,
        quality: data.quality,
        city: data.city
          ? { equals: data.city, mode: "insensitive" }
          : null,
        ...activeAt(now),
      },
    });
    if (current.length && !current.some((c) => c.id === replacesId)) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Ya existe una tarifa vigente para ese tipo, calidad y ciudad. Usa «Reemplazar» para crear una nueva versión.",
      });
    }
    const created = await db.$transaction(async (tx) => {
      if (current.length) {
        await tx.constructionCostRate.updateMany({
          where: { id: { in: current.map((c) => c.id) } },
          data: { validTo: now },
        });
      }
      return tx.constructionCostRate.create({
        data: { ...data, validFrom: now, createdById: ctx.user.id },
      });
    });
    await audit(ctx.user.id, "CONSTRUCTION_RATE_CREATED", "ConstructionCostRate", created.id, {
      ...data,
      replaced: current.map((c) => ({ id: c.id, costPerM2: c.costPerM2 })),
    });
    return created;
  });

export const retireConstructionRate = adminProcedure
  .input(z.object({ id: z.number() }))
  .mutation(async ({ input, ctx }) => {
    const now = new Date();
    const r = await db.constructionCostRate.updateMany({
      where: { id: input.id, ...activeAt(now) },
      data: { validTo: now },
    });
    if (r.count === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Tarifa no encontrada o ya no vigente." });
    }
    await audit(ctx.user.id, "CONSTRUCTION_RATE_RETIRED", "ConstructionCostRate", input.id, {});
    return { success: true };
  });

export const createLandZone = adminProcedure
  .input(
    z.object({
      city: z.string().trim().min(2),
      sector: z.string().trim().min(2),
      valuePerM2: z.number().positive().max(50000),
      source: z.string().trim().min(5, "Indica la fuente (al menos 5 caracteres)."),
      notes: z.string().trim().max(2000).optional(),
      replacesId: z.number().optional(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const now = new Date();
    const { replacesId, ...data } = input;
    const current = await db.landValueZone.findMany({
      where: {
        city: { equals: data.city, mode: "insensitive" },
        sector: { equals: data.sector, mode: "insensitive" },
        ...activeAt(now),
      },
    });
    if (current.length && !current.some((c) => c.id === replacesId)) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Ya existe un valor vigente para esa ciudad y sector. Usa «Reemplazar» para crear una nueva versión.",
      });
    }
    const created = await db.$transaction(async (tx) => {
      if (current.length) {
        await tx.landValueZone.updateMany({
          where: { id: { in: current.map((c) => c.id) } },
          data: { validTo: now },
        });
      }
      return tx.landValueZone.create({
        data: { ...data, validFrom: now, createdById: ctx.user.id },
      });
    });
    await audit(ctx.user.id, "LAND_ZONE_CREATED", "LandValueZone", created.id, {
      ...data,
      replaced: current.map((c) => ({ id: c.id, valuePerM2: c.valuePerM2 })),
    });
    return created;
  });

export const retireLandZone = adminProcedure
  .input(z.object({ id: z.number() }))
  .mutation(async ({ input, ctx }) => {
    const now = new Date();
    const r = await db.landValueZone.updateMany({
      where: { id: input.id, ...activeAt(now) },
      data: { validTo: now },
    });
    if (r.count === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Zona no encontrada o ya no vigente." });
    }
    await audit(ctx.user.id, "LAND_ZONE_RETIRED", "LandValueZone", input.id, {});
    return { success: true };
  });

// ---------------------------------------------------------------------------
// Datos para el formulario de generación y vista previa del cálculo
// ---------------------------------------------------------------------------

async function loadForValuation(userId: number, isRev: boolean, propertyId: number) {
  const property = await db.property.findUnique({
    where: { id: propertyId },
    include: propertyValuationInclude,
  });
  if (!property) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Inmueble no encontrado." });
  }
  if (property.userId !== userId && !isRev) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Acceso denegado." });
  }
  return property;
}

export const getValuationInputs = protectedProcedure
  .input(z.object({ propertyId: z.number() }))
  .query(async ({ input, ctx }) => {
    const property = await loadForValuation(ctx.user.id, isReviewer(ctx.user), input.propertyId);
    const now = new Date();

    const constructionRates = await Promise.all(
      Object.values(ConstructionQuality).map(async (quality) => ({
        quality,
        rate: await findConstructionRate(property.type, quality, property.city, now),
      })),
    );
    const landZones = await listLandZonesForCity(property.city, now);
    const subjectArea = subjectReferenceArea(property);
    const market = marketApproach(property.comparables, subjectArea);

    return {
      property: {
        id: property.id,
        type: property.type,
        city: property.city,
        landArea: property.landArea,
        builtArea: property.builtArea,
        yearBuilt: property.yearBuilt,
        conservationState: property.conservationState,
        rentableUnits: property.rentableUnits,
      },
      subjectArea,
      chronologicalAge: property.yearBuilt
        ? Math.max(0, now.getFullYear() - property.yearBuilt)
        : null,
      totalUsefulLife: determineTotalUsefulLife(
        property.type,
        property.structureType,
        property.masonryType,
      ),
      constructionRates,
      landZones,
      market: {
        count: market.count,
        meanPricePerM2: market.meanPricePerM2,
        coefficientOfVariation: market.coefficientOfVariation,
        value: market.value,
        warnings: market.warnings,
      },
      additionalWorksValue: property.additionalWorks.reduce((s, w) => s + w.depreciatedValue, 0),
    };
  });

export const previewValuation = protectedProcedure
  .input(previewInputSchema)
  .query(async ({ input, ctx }) => {
    const property = await loadForValuation(ctx.user.id, isReviewer(ctx.user), input.propertyId);
    const v = await resolveValuation(property, input);
    return {
      errors: v.errors,
      warnings: v.warnings,
      subjectArea: v.subjectArea,
      marketValue: v.market.value,
      costValue: v.cost.value,
      incomeValue: v.income?.value ?? null,
      finalValue: v.finalValue,
      realizationValue: v.realizationValue,
      cost: {
        landValue: v.cost.landValue,
        replacementCostNew: v.cost.replacementCostNew,
        depreciationPercent: v.cost.depreciation?.depreciationPercent ?? null,
        depreciationAmount: v.cost.depreciationAmount,
        constructionValue: v.cost.constructionValue,
        additionalWorksValue: v.cost.additionalWorksValue,
      },
      income: v.income,
      market: {
        count: v.market.count,
        meanPricePerM2: v.market.meanPricePerM2,
        coefficientOfVariation: v.market.coefficientOfVariation,
      },
    };
  });
