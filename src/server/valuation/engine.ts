/**
 * Motor de valoración: enfoques de mercado (homologación), costo y renta, y
 * conciliación. Funciones puras, sin acceso a base de datos ni a la IA, para
 * poder probarlas con casos calculados a mano.
 */

import {
  calculateDepreciation,
  depreciatedValue,
  type DepreciationMethod,
  type DepreciationResult,
} from "./depreciation";

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

export const roundTo = (n: number, decimals = 2) => {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
};

/** Redondeo al dólar (SBS, numeral 3.5.6: valores sin centavos). */
export const roundUsd = (n: number) => Math.round(n);

function mean(values: number[]) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Desviación estándar muestral (n − 1). */
function sampleStdDev(values: number[]) {
  if (values.length < 2) return 0;
  const m = mean(values);
  const v =
    values.reduce((acc, x) => acc + (x - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(v);
}

/** Distancia en metros entre dos coordenadas (haversine). */
export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ---------------------------------------------------------------------------
// Enfoque de mercado (homologación)
// ---------------------------------------------------------------------------

/** Límites recomendados para cada factor y para el factor resultante. */
export const FACTOR_LIMITS = { min: 0.5, max: 1.5 } as const;
export const TOTAL_FACTOR_WARNING = { min: 0.7, max: 1.3 } as const;
/** Coeficiente de variación a partir del cual la muestra se considera dispersa. */
export const CV_WARNING_THRESHOLD = 0.15;
export const MIN_COMPARABLES = 3;

export type ComparableFactors = {
  negotiationFactor: number;
  locationAdjustment: number;
  sizeAdjustment: number;
  ageAdjustment: number;
  qualityAdjustment: number;
  otherAdjustment: number;
};

export type ComparableInput = ComparableFactors & {
  id?: number;
  address?: string;
  price: number;
  area: number;
  included?: boolean;
};

export type HomologatedComparable = ComparableInput & {
  pricePerM2: number;
  totalFactor: number;
  homologatedPricePerM2: number;
  warnings: string[];
};

export function homologateComparable(c: ComparableInput): HomologatedComparable {
  if (!(c.area > 0)) throw new Error("El área del comparable debe ser mayor que cero.");
  if (!(c.price > 0)) throw new Error("El precio del comparable debe ser mayor que cero.");

  const pricePerM2 = c.price / c.area;
  const totalFactor =
    c.negotiationFactor *
    c.locationAdjustment *
    c.sizeAdjustment *
    c.ageAdjustment *
    c.qualityAdjustment *
    c.otherAdjustment;

  const warnings: string[] = [];
  if (
    totalFactor < TOTAL_FACTOR_WARNING.min ||
    totalFactor > TOTAL_FACTOR_WARNING.max
  ) {
    warnings.push(
      `El factor de homologación total (${totalFactor.toFixed(3)}) está fuera de ` +
        `${TOTAL_FACTOR_WARNING.min}–${TOTAL_FACTOR_WARNING.max}: el comparable ` +
        `quizá no sea realmente comparable.`,
    );
  }

  return {
    ...c,
    pricePerM2,
    totalFactor,
    homologatedPricePerM2: pricePerM2 * totalFactor,
    warnings,
  };
}

export type MarketApproachResult = {
  comparables: HomologatedComparable[];
  /** Solo los incluidos en el cálculo. */
  count: number;
  meanPricePerM2: number | null;
  medianPricePerM2: number | null;
  stdDevPricePerM2: number | null;
  coefficientOfVariation: number | null;
  minPricePerM2: number | null;
  maxPricePerM2: number | null;
  subjectArea: number | null;
  /** Valor indicado = media del $/m² homologado × área del sujeto. */
  value: number | null;
  warnings: string[];
};

export function marketApproach(
  comparables: ComparableInput[],
  subjectArea: number | null | undefined,
): MarketApproachResult {
  const rows = comparables.map(homologateComparable);
  const used = rows.filter((r) => r.included !== false);
  const prices = used.map((r) => r.homologatedPricePerM2);
  const warnings: string[] = [];

  if (used.length === 0) {
    warnings.push("No hay comparables incluidos: el enfoque de mercado no está disponible.");
  } else if (used.length < MIN_COMPARABLES) {
    warnings.push(
      `El análisis de mercado se basa en ${used.length} comparable(s), menos del ` +
        `mínimo recomendado de ${MIN_COMPARABLES}.`,
    );
  }

  const area = subjectArea && subjectArea > 0 ? subjectArea : null;
  if (used.length > 0 && !area) {
    warnings.push(
      "El inmueble no tiene área de referencia registrada: no se puede aplicar el $/m² homologado.",
    );
  }

  if (prices.length === 0) {
    return {
      comparables: rows,
      count: 0,
      meanPricePerM2: null,
      medianPricePerM2: null,
      stdDevPricePerM2: null,
      coefficientOfVariation: null,
      minPricePerM2: null,
      maxPricePerM2: null,
      subjectArea: area,
      value: null,
      warnings,
    };
  }

  const m = mean(prices);
  const sd = sampleStdDev(prices);
  const cv = m > 0 ? sd / m : null;
  if (cv !== null && prices.length >= 2 && cv > CV_WARNING_THRESHOLD) {
    warnings.push(
      `Coeficiente de variación de ${(cv * 100).toFixed(1)} % (> ${CV_WARNING_THRESHOLD * 100} %): ` +
        `la muestra es dispersa; revise los ajustes o excluya valores atípicos.`,
    );
  }
  for (const r of used) {
    for (const w of r.warnings) {
      warnings.push(`${r.address ?? `Comparable ${r.id ?? ""}`}: ${w}`);
    }
  }

  return {
    comparables: rows,
    count: prices.length,
    meanPricePerM2: m,
    medianPricePerM2: median(prices),
    stdDevPricePerM2: sd,
    coefficientOfVariation: cv,
    minPricePerM2: Math.min(...prices),
    maxPricePerM2: Math.max(...prices),
    subjectArea: area,
    value: area ? m * area : null,
    warnings,
  };
}

/** Área con la que se compara: terreno para lotes, construcción en los demás. */
export function subjectReferenceArea(property: {
  type: string;
  builtArea?: number | null;
  landArea?: number | null;
}): number | null {
  const a = property.type === "LAND" ? property.landArea : property.builtArea;
  return a && a > 0 ? a : null;
}

// ---------------------------------------------------------------------------
// Enfoque de costo
// ---------------------------------------------------------------------------

export type CostApproachInput = {
  landArea: number | null | undefined;
  landValuePerM2: number | null | undefined;
  builtArea: number | null | undefined;
  constructionCostPerM2: number | null | undefined;
  depreciationMethod: DepreciationMethod;
  chronologicalAge: number;
  totalUsefulLife: number;
  conservationState?: string | null;
  residualValuePercent?: number;
  additionalWorksValue?: number;
};

export type CostApproachResult = {
  landValue: number;
  replacementCostNew: number;
  depreciation: DepreciationResult | null;
  depreciationAmount: number;
  constructionValue: number;
  additionalWorksValue: number;
  value: number | null;
  warnings: string[];
};

export function costApproach(input: CostApproachInput): CostApproachResult {
  const warnings: string[] = [];
  const landArea = input.landArea ?? 0;
  const builtArea = input.builtArea ?? 0;

  if (landArea > 0 && !(input.landValuePerM2 && input.landValuePerM2 > 0)) {
    warnings.push("Falta el valor unitario del suelo: el terreno no se incluye en el enfoque de costo.");
  }
  if (builtArea > 0 && !(input.constructionCostPerM2 && input.constructionCostPerM2 > 0)) {
    warnings.push("Falta el costo unitario de construcción: la edificación no se incluye en el enfoque de costo.");
  }

  const landValue =
    landArea > 0 && input.landValuePerM2 ? landArea * input.landValuePerM2 : 0;
  const replacementCostNew =
    builtArea > 0 && input.constructionCostPerM2
      ? builtArea * input.constructionCostPerM2
      : 0;

  let depreciation: DepreciationResult | null = null;
  let depreciationAmount = 0;
  let constructionValue = 0;
  if (replacementCostNew > 0) {
    depreciation = calculateDepreciation({
      method: input.depreciationMethod,
      chronologicalAge: input.chronologicalAge,
      totalUsefulLife: input.totalUsefulLife,
      conservationState: input.conservationState,
    });
    const d = depreciatedValue(
      replacementCostNew,
      depreciation.depreciationPercent,
      input.residualValuePercent ?? 0,
    );
    depreciationAmount = d.depreciationAmount;
    constructionValue = d.currentValue;
  }

  const additionalWorksValue = input.additionalWorksValue ?? 0;
  const total = landValue + constructionValue + additionalWorksValue;

  return {
    landValue,
    replacementCostNew,
    depreciation,
    depreciationAmount,
    constructionValue,
    additionalWorksValue,
    value: total > 0 ? total : null,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Enfoque de renta (capitalización directa)
// ---------------------------------------------------------------------------

export type IncomeApproachInput = {
  monthlyRent: number;
  vacancyPercent: number;
  operatingExpensesPercent: number;
  capitalizationRate: number;
};

export type IncomeApproachResult = {
  potentialGrossIncome: number;
  vacancyLoss: number;
  effectiveGrossIncome: number;
  operatingExpenses: number;
  netOperatingIncome: number;
  capitalizationRate: number;
  value: number;
};

/**
 * Ingreso bruto potencial → menos vacancia y morosidad → ingreso bruto
 * efectivo → menos gastos operativos (sobre el ingreso efectivo) → ingreso
 * neto operativo / tasa de capitalización.
 */
export function incomeApproach(i: IncomeApproachInput): IncomeApproachResult {
  if (!(i.capitalizationRate > 0)) {
    throw new Error("La tasa de capitalización debe ser mayor que cero.");
  }
  const potentialGrossIncome = i.monthlyRent * 12;
  const vacancyLoss = potentialGrossIncome * (i.vacancyPercent / 100);
  const effectiveGrossIncome = potentialGrossIncome - vacancyLoss;
  const operatingExpenses = effectiveGrossIncome * (i.operatingExpensesPercent / 100);
  const netOperatingIncome = effectiveGrossIncome - operatingExpenses;
  return {
    potentialGrossIncome,
    vacancyLoss,
    effectiveGrossIncome,
    operatingExpenses,
    netOperatingIncome,
    capitalizationRate: i.capitalizationRate,
    value: netOperatingIncome / (i.capitalizationRate / 100),
  };
}

// ---------------------------------------------------------------------------
// Conciliación
// ---------------------------------------------------------------------------

export type ApproachWeights = { market: number; cost: number; income: number };

export type ReconciliationInput = {
  marketValue: number | null;
  costValue: number | null;
  incomeValue: number | null;
  weights: ApproachWeights;
  realizationPercent: number;
};

export type ReconciliationResult =
  | {
      ok: true;
      finalValue: number;
      realizationValue: number;
      /** Diferencia entre el mayor y el menor de los enfoques usados, en % del menor. */
      spreadPercent: number | null;
      warnings: string[];
    }
  | { ok: false; errors: string[] };

export function reconcile(input: ReconciliationInput): ReconciliationResult {
  const { weights } = input;
  const errors: string[] = [];
  const entries: Array<[keyof ApproachWeights, string, number | null]> = [
    ["market", "mercado", input.marketValue],
    ["cost", "costo", input.costValue],
    ["income", "renta", input.incomeValue],
  ];

  for (const [key, label, value] of entries) {
    const w = weights[key];
    if (w < 0 || w > 100) errors.push(`El peso del enfoque de ${label} debe estar entre 0 y 100.`);
    if (w > 0 && (value === null || !(value > 0))) {
      errors.push(`El enfoque de ${label} no tiene valor calculado; su peso debe ser 0.`);
    }
  }
  const sum = weights.market + weights.cost + weights.income;
  if (Math.abs(sum - 100) > 0.01) {
    errors.push(`Los pesos deben sumar 100 % (suman ${roundTo(sum)} %).`);
  }
  if (!(input.realizationPercent >= 50 && input.realizationPercent <= 100)) {
    errors.push("El porcentaje de realización debe estar entre 50 y 100.");
  }
  if (errors.length) return { ok: false, errors };

  let finalValue = 0;
  const used: number[] = [];
  for (const [key, , value] of entries) {
    if (weights[key] > 0 && value) {
      finalValue += value * (weights[key] / 100);
      used.push(value);
    }
  }

  const warnings: string[] = [];
  let spreadPercent: number | null = null;
  if (used.length >= 2) {
    const lo = Math.min(...used);
    const hi = Math.max(...used);
    spreadPercent = ((hi - lo) / lo) * 100;
    if (spreadPercent > 25) {
      warnings.push(
        `Los enfoques ponderados difieren en ${spreadPercent.toFixed(1)} %: ` +
          `la justificación de la conciliación debe explicar la diferencia.`,
      );
    }
  }

  const marketBase = input.marketValue ?? finalValue;
  return {
    ok: true,
    finalValue: roundUsd(finalValue),
    realizationValue: roundUsd(marketBase * (input.realizationPercent / 100)),
    spreadPercent,
    warnings,
  };
}
