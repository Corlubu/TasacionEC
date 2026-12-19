/**
 * Une los datos del inmueble, las tablas paramétricas vigentes y las
 * decisiones del perito, y ejecuta el motor de valoración. Lo usan la vista
 * previa (sin IA ni escritura) y la generación del informe, para que ambos
 * calculen exactamente lo mismo.
 */
import { z } from "zod";
import { ConstructionQuality, type Prisma } from "@prisma/client";
import { db } from "~/server/db";
import {
  DEPRECIATION_METHODS,
  determineTotalUsefulLife,
  CONSERVATION_TO_HEIDECKE,
  HEIDECKE_COEFFICIENTS,
} from "./depreciation";
import {
  costApproach,
  incomeApproach,
  marketApproach,
  reconcile,
  subjectReferenceArea,
  type CostApproachResult,
  type IncomeApproachResult,
  type MarketApproachResult,
} from "./engine";

export const QUALITY_LABELS: Record<ConstructionQuality, string> = {
  ECONOMIC: "Económica",
  STANDARD: "Estándar",
  GOOD: "Buena",
  LUXURY: "Lujo",
};

const sourceText = z
  .string()
  .trim()
  .min(5, "Indica la fuente del valor (al menos 5 caracteres).");

export const valuationInputSchema = z.object({
  propertyId: z.number(),
  depreciationMethod: z.enum(DEPRECIATION_METHODS).default("Ross-Heidecke"),
  constructionQuality: z.nativeEnum(ConstructionQuality).optional(),
  constructionCost: z
    .object({
      rateId: z.number().optional(),
      manualCostPerM2: z.number().positive().optional(),
      manualSource: sourceText.optional(),
    })
    .optional(),
  land: z
    .object({
      zoneId: z.number().optional(),
      manualValuePerM2: z.number().positive().optional(),
      manualSource: sourceText.optional(),
    })
    .optional(),
  residualValuePercent: z.number().min(0).max(30).default(0),
  income: z
    .object({
      monthlyRent: z.number().positive(),
      vacancyPercent: z.number().min(0).max(50),
      operatingExpensesPercent: z.number().min(0).max(80),
      capitalizationRate: z.number().gt(0).max(30),
    })
    .optional(),
  weights: z.object({
    market: z.number().min(0).max(100),
    cost: z.number().min(0).max(100),
    income: z.number().min(0).max(100),
  }),
  realizationPercent: z.number().min(50).max(100),
  reconciliationNotes: z
    .string()
    .trim()
    .min(
      30,
      "La justificación de la conciliación debe tener al menos 30 caracteres.",
    )
    .max(5000),
  cadastralValue: z.number().nonnegative().optional(),
});

/** La vista previa admite la justificación incompleta. */
export const previewInputSchema = valuationInputSchema.extend({
  reconciliationNotes: z.string().max(5000).optional(),
});

export type ValuationInput = z.infer<typeof previewInputSchema>;

export const propertyValuationInclude = {
  valuationRequest: true,
  comparables: { orderBy: { distance: "asc" } },
  riskAssessments: { orderBy: { createdAt: "desc" }, take: 1 },
  additionalWorks: true,
} satisfies Prisma.PropertyInclude;

export type PropertyForValuation = Prisma.PropertyGetPayload<{
  include: typeof propertyValuationInclude;
}>;

/** Filtro de vigencia a una fecha. */
export function activeAt(now: Date) {
  return {
    validFrom: { lte: now },
    OR: [{ validTo: null }, { validTo: { gt: now } }],
  };
}

/**
 * Costo de construcción vigente para el tipo y calidad: primero el de la
 * ciudad del inmueble y, si no hay, el nacional (city = null).
 */
export async function findConstructionRate(
  propertyType: PropertyForValuation["type"],
  quality: ConstructionQuality,
  city: string,
  now = new Date(),
) {
  const base = { propertyType, quality, ...activeAt(now) };
  return (
    (await db.constructionCostRate.findFirst({
      where: { ...base, city: { equals: city.trim(), mode: "insensitive" } },
      orderBy: { validFrom: "desc" },
    })) ??
    (await db.constructionCostRate.findFirst({
      where: { ...base, city: null },
      orderBy: { validFrom: "desc" },
    }))
  );
}

export function listLandZonesForCity(city: string, now = new Date()) {
  return db.landValueZone.findMany({
    where: {
      city: { equals: city.trim(), mode: "insensitive" },
      ...activeAt(now),
    },
    orderBy: { sector: "asc" },
  });
}

export type AppliedRate =
  | {
      kind: "table";
      id: number;
      valuePerM2: number;
      source: string;
      validFrom: string;
      label: string;
    }
  | { kind: "manual"; valuePerM2: number; source: string; label: string };

export type ResolvedValuation = {
  errors: string[];
  warnings: string[];
  subjectArea: number | null;
  chronologicalAge: number;
  totalUsefulLife: number;
  constructionRate: AppliedRate | null;
  landRate: AppliedRate | null;
  market: MarketApproachResult;
  cost: CostApproachResult;
  income: IncomeApproachResult | null;
  finalValue: number | null;
  realizationValue: number | null;
  spreadPercent: number | null;
};

export async function resolveValuation(
  property: PropertyForValuation,
  input: ValuationInput,
  now = new Date(),
): Promise<ResolvedValuation> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const builtArea = property.builtArea ?? 0;
  const landArea = property.landArea ?? 0;

  // ---- Costo de construcción ----
  let constructionRate: AppliedRate | null = null;
  const cc = input.constructionCost;
  if (cc?.manualCostPerM2) {
    if (!cc.manualSource) {
      errors.push("Indica la fuente del costo de construcción ingresado manualmente.");
    } else {
      constructionRate = {
        kind: "manual",
        valuePerM2: cc.manualCostPerM2,
        source: cc.manualSource,
        label: "Valor ingresado por el perito",
      };
    }
  } else if (cc?.rateId) {
    const rate = await db.constructionCostRate.findFirst({
      where: { id: cc.rateId, ...activeAt(now) },
    });
    if (!rate) {
      errors.push("La tarifa de construcción seleccionada no existe o ya no está vigente.");
    } else if (rate.propertyType !== property.type) {
      errors.push("La tarifa de construcción seleccionada es de otro tipo de inmueble.");
    } else {
      constructionRate = {
        kind: "table",
        id: rate.id,
        valuePerM2: rate.costPerM2,
        source: rate.source,
        validFrom: rate.validFrom.toISOString(),
        label: `${QUALITY_LABELS[rate.quality]} – ${rate.city ?? "Nacional"}`,
      };
    }
  }
  if (builtArea > 0 && !constructionRate && input.weights.cost > 0) {
    errors.push(
      "Falta el costo de construcción por m²: elige una tarifa vigente o ingrésalo con su fuente.",
    );
  }

  // ---- Valor del suelo ----
  let landRate: AppliedRate | null = null;
  const ld = input.land;
  if (ld?.manualValuePerM2) {
    if (!ld.manualSource) {
      errors.push("Indica la fuente del valor del suelo ingresado manualmente.");
    } else {
      landRate = {
        kind: "manual",
        valuePerM2: ld.manualValuePerM2,
        source: ld.manualSource,
        label: "Valor ingresado por el perito",
      };
    }
  } else if (ld?.zoneId) {
    const zone = await db.landValueZone.findFirst({
      where: { id: ld.zoneId, ...activeAt(now) },
    });
    if (!zone) {
      errors.push("La zona de valor del suelo seleccionada no existe o ya no está vigente.");
    } else {
      landRate = {
        kind: "table",
        id: zone.id,
        valuePerM2: zone.valuePerM2,
        source: zone.source,
        validFrom: zone.validFrom.toISOString(),
        label: `${zone.city} – ${zone.sector}`,
      };
    }
  }
  if (landArea > 0 && !landRate && input.weights.cost > 0) {
    errors.push(
      "Falta el valor del suelo por m²: elige una zona vigente o ingrésalo con su fuente.",
    );
  }

  // ---- Edad y vida útil ----
  const currentYear = now.getFullYear();
  if (builtArea > 0 && !property.yearBuilt) {
    warnings.push("No se registró el año de construcción: se asume edad 0 para la depreciación.");
  }
  const chronologicalAge = property.yearBuilt
    ? Math.max(0, currentYear - property.yearBuilt)
    : 0;
  const totalUsefulLife = determineTotalUsefulLife(
    property.type,
    property.structureType,
    property.masonryType,
  );

  // ---- Enfoques ----
  const subjectArea = subjectReferenceArea(property);
  const market = marketApproach(
    property.comparables.map((c) => ({
      id: c.id,
      address: c.address,
      price: c.price,
      area: c.area,
      included: c.included,
      negotiationFactor: c.negotiationFactor,
      locationAdjustment: c.locationAdjustment,
      sizeAdjustment: c.sizeAdjustment,
      ageAdjustment: c.ageAdjustment,
      qualityAdjustment: c.qualityAdjustment,
      otherAdjustment: c.otherAdjustment,
    })),
    subjectArea,
  );

  const additionalWorksValue = property.additionalWorks.reduce(
    (sum, w) => sum + w.depreciatedValue,
    0,
  );
  const cost = costApproach({
    landArea,
    landValuePerM2: landRate?.valuePerM2,
    builtArea,
    constructionCostPerM2: constructionRate?.valuePerM2,
    depreciationMethod: input.depreciationMethod,
    chronologicalAge,
    totalUsefulLife,
    conservationState: property.conservationState,
    residualValuePercent: input.residualValuePercent,
    additionalWorksValue,
  });

  const income = input.income ? incomeApproach(input.income) : null;

  if (input.weights.market > 0) warnings.push(...market.warnings);
  if (input.weights.cost > 0) warnings.push(...cost.warnings);

  const rec = reconcile({
    marketValue: market.value,
    costValue: cost.value,
    incomeValue: income?.value ?? null,
    weights: input.weights,
    realizationPercent: input.realizationPercent,
  });
  if (!rec.ok) errors.push(...rec.errors);
  else warnings.push(...rec.warnings);

  return {
    errors,
    warnings,
    subjectArea,
    chronologicalAge,
    totalUsefulLife,
    constructionRate,
    landRate,
    market,
    cost,
    income,
    finalValue: rec.ok ? rec.finalValue : null,
    realizationValue: rec.ok ? rec.realizationValue : null,
    spreadPercent: rec.ok ? rec.spreadPercent : null,
  };
}

/** Todo lo necesario para reproducir el cálculo, guardado con el informe. */
export function buildParametersSnapshot(
  property: PropertyForValuation,
  input: ValuationInput,
  v: ResolvedValuation,
) {
  return {
    calculationDate: new Date().toISOString(),
    engineVersion: 2,
    currency: "USD",
    inputs: {
      depreciationMethod: input.depreciationMethod,
      constructionQuality: input.constructionQuality ?? null,
      residualValuePercent: input.residualValuePercent,
      weights: input.weights,
      realizationPercent: input.realizationPercent,
      income: input.income ?? null,
      cadastralValue: input.cadastralValue ?? null,
    },
    rates: { construction: v.constructionRate, land: v.landRate },
    depreciationIndices: {
      totalUsefulLife: v.totalUsefulLife,
      chronologicalAge: v.chronologicalAge,
      depreciationPercent: v.cost.depreciation?.depreciationPercent ?? 0,
      remainingUsefulLife: v.cost.depreciation?.remainingUsefulLife ?? null,
    },
    heidecke: {
      conservationState: property.conservationState ?? "REGULAR",
      conservationToHeidecke: CONSERVATION_TO_HEIDECKE,
      coefficients: HEIDECKE_COEFFICIENTS,
      appliedCoefficient: v.cost.depreciation?.heideckeCoefficient ?? null,
      rossFactor: v.cost.depreciation?.rossFactor ?? null,
    },
    marketData: {
      subjectArea: v.subjectArea,
      comparablesCount: v.market.count,
      meanPricePerM2: v.market.meanPricePerM2,
      medianPricePerM2: v.market.medianPricePerM2,
      stdDevPricePerM2: v.market.stdDevPricePerM2,
      coefficientOfVariation: v.market.coefficientOfVariation,
      minPricePerM2: v.market.minPricePerM2,
      maxPricePerM2: v.market.maxPricePerM2,
      comparables: v.market.comparables.map((c) => ({
        id: c.id,
        address: c.address,
        price: c.price,
        area: c.area,
        pricePerM2: c.pricePerM2,
        factors: {
          negotiation: c.negotiationFactor,
          location: c.locationAdjustment,
          size: c.sizeAdjustment,
          age: c.ageAdjustment,
          quality: c.qualityAdjustment,
          other: c.otherAdjustment,
        },
        totalFactor: c.totalFactor,
        homologatedPricePerM2: c.homologatedPricePerM2,
        included: c.included !== false,
      })),
    },
    costData: {
      landValue: v.cost.landValue,
      replacementCostNew: v.cost.replacementCostNew,
      depreciationAmount: v.cost.depreciationAmount,
      constructionValue: v.cost.constructionValue,
      additionalWorksValue: v.cost.additionalWorksValue,
    },
    incomeData: v.income,
    additionalWorks: property.additionalWorks.map((w) => ({
      name: w.name,
      replacementCost: w.replacementCost,
      depreciatedValue: w.depreciatedValue,
    })),
    spreadPercent: v.spreadPercent,
    warnings: v.warnings,
    propertySnapshot: {
      type: property.type,
      city: property.city,
      landArea: property.landArea,
      builtArea: property.builtArea,
      yearBuilt: property.yearBuilt,
      conservationState: property.conservationState,
      structureType: property.structureType,
      masonryType: property.masonryType,
    },
  };
}
