/**
 * Depreciación de construcciones.
 *
 * Métodos implementados:
 *  - Ross-Heidecke: combina la depreciación por edad (Ross) con el estado de
 *    conservación (Heidecke):
 *        Kr = ½ · (x/n + (x/n)²)          (x = edad, n = vida útil total)
 *        D  = Kr + (1 − Kr) · C           (C = coeficiente de Heidecke)
 *  - Lineal: D = x/n.
 *
 * Fitto-Corvini se retiró: la versión anterior era una parábola que no
 * corresponde al método (que se basa en una tabla de doble entrada % de vida
 * consumida × estado). Debe volver a agregarse cargando la tabla oficial.
 */

export type ConservationStateKey =
  | "EXCELLENT"
  | "GOOD"
  | "REGULAR"
  | "POOR"
  | "VERY_POOR";

export const DEPRECIATION_METHODS = ["Ross-Heidecke", "Lineal"] as const;
export type DepreciationMethod = (typeof DEPRECIATION_METHODS)[number];

/** Coeficientes de Heidecke (fracción 0–1) por estado de conservación. */
export const HEIDECKE_COEFFICIENTS: Record<string, number> = {
  "1": 0, // Nuevo / no requiere reparaciones
  "1.5": 0.00032,
  "2": 0.0252, // Regular, requiere reparaciones sencillas
  "2.5": 0.0809,
  "3": 0.181, // Requiere reparaciones sencillas a importantes
  "3.5": 0.332,
  "4": 0.526, // Requiere reparaciones importantes
  "4.5": 0.752,
  "5": 1, // Sin valor (para demolición)
};

/**
 * Correspondencia entre el estado de conservación registrado en la ficha y el
 * estado de Heidecke. VERY_POOR se asimila a 4.5 (y no a 5, que implica
 * demolición).
 */
export const CONSERVATION_TO_HEIDECKE: Record<ConservationStateKey, string> = {
  EXCELLENT: "1",
  GOOD: "2",
  REGULAR: "3",
  POOR: "4",
  VERY_POOR: "4.5",
};

export function heideckeCoefficient(state: string | null | undefined): number {
  const key =
    CONSERVATION_TO_HEIDECKE[(state ?? "REGULAR") as ConservationStateKey] ??
    CONSERVATION_TO_HEIDECKE.REGULAR;
  return HEIDECKE_COEFFICIENTS[key]!;
}

export type DepreciationResult = {
  /** Porcentaje de depreciación (0–100), redondeado a 2 decimales. */
  depreciationPercent: number;
  /** Vida útil remanente en años. */
  remainingUsefulLife: number;
  /** Edad usada en el cálculo (acotada entre 0 y la vida útil). */
  effectiveAge: number;
  /** Coeficiente de Heidecke aplicado (solo Ross-Heidecke). */
  heideckeCoefficient?: number;
  /** Factor de Ross aplicado (solo Ross-Heidecke). */
  rossFactor?: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calculateDepreciation(params: {
  method: DepreciationMethod;
  chronologicalAge: number;
  totalUsefulLife: number;
  conservationState?: string | null;
}): DepreciationResult {
  const { method, totalUsefulLife } = params;

  if (!(totalUsefulLife > 0)) {
    throw new Error("La vida útil total debe ser mayor que cero.");
  }

  // Un año de construcción futuro o una edad mayor que la vida útil se acotan.
  const age = Math.min(
    Math.max(0, params.chronologicalAge || 0),
    totalUsefulLife,
  );
  const ratio = age / totalUsefulLife;
  const remainingUsefulLife = round2(totalUsefulLife - age);

  if (method === "Lineal") {
    return {
      depreciationPercent: round2(ratio * 100),
      remainingUsefulLife,
      effectiveAge: age,
    };
  }

  const rossFactor = 0.5 * (ratio + ratio * ratio);
  const c = heideckeCoefficient(params.conservationState);
  const depreciation = rossFactor + (1 - rossFactor) * c;

  return {
    depreciationPercent: round2(Math.min(1, depreciation) * 100),
    remainingUsefulLife,
    effectiveAge: age,
    heideckeCoefficient: c,
    rossFactor,
  };
}

/**
 * Valor actual de la construcción: VA = VN − (VN − VR) · D, donde VR es el
 * valor residual (porcentaje del valor de reposición nuevo, por defecto 0).
 */
export function depreciatedValue(
  replacementCostNew: number,
  depreciationPercent: number,
  residualValuePercent = 0,
): { depreciationAmount: number; currentValue: number } {
  const residual = replacementCostNew * (residualValuePercent / 100);
  const depreciationAmount =
    (replacementCostNew - residual) * (depreciationPercent / 100);
  return {
    depreciationAmount,
    currentValue: replacementCostNew - depreciationAmount,
  };
}

/** Vida útil total (años) según tipo de inmueble y sistema constructivo. */
export function determineTotalUsefulLife(
  propertyType: string,
  structureType?: string | null,
  masonryType?: string | null,
): number {
  const baseUsefulLife: Record<string, number> = {
    HOUSE: 50,
    APARTMENT: 60,
    COMMERCIAL: 40,
    INDUSTRIAL: 35,
  };

  let usefulLife = baseUsefulLife[propertyType] ?? 50;

  if (structureType === "REINFORCED_CONCRETE") usefulLife += 10;
  else if (structureType === "STEEL") usefulLife += 5;
  else if (structureType === "WOOD") usefulLife -= 10;

  // Adobe y bahareque son tipos de mampostería, no de estructura (antes se
  // comparaban contra structureType y nunca se aplicaban).
  if (masonryType === "ADOBE" || masonryType === "BAHAREQUE") usefulLife -= 15;

  return Math.max(20, usefulLife);
}
