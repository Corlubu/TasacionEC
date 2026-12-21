import { test } from "node:test";
import assert from "node:assert/strict";
import {
  costApproach,
  distanceMeters,
  homologateComparable,
  incomeApproach,
  marketApproach,
  reconcile,
  subjectReferenceArea,
  type ComparableInput,
} from "./engine";

const near = (actual: number | null, expected: number, eps = 1e-6) =>
  assert.ok(
    actual !== null && Math.abs(actual - expected) < eps,
    `esperado ${expected}, obtenido ${actual}`,
  );

const neutral = {
  negotiationFactor: 1,
  locationAdjustment: 1,
  sizeAdjustment: 1,
  ageAdjustment: 1,
  qualityAdjustment: 1,
  otherAdjustment: 1,
};

// Tres ofertas con 5 % de negociación y ajustes distintos (calculado a mano):
//  1) 120 000 / 100 m² = 1 200 × 0,95 × 1,05            = 1 197,000
//  2) 150 000 / 120 m² = 1 250 × 0,95 × 1,02 × 0,98     = 1 187,025
//  3)  99 000 /  90 m² = 1 100 × 0,95 × 1,10            = 1 149,500
const comps: ComparableInput[] = [
  { ...neutral, price: 120000, area: 100, negotiationFactor: 0.95, locationAdjustment: 1.05 },
  { ...neutral, price: 150000, area: 120, negotiationFactor: 0.95, sizeAdjustment: 1.02, ageAdjustment: 0.98 },
  { ...neutral, price: 99000, area: 90, negotiationFactor: 0.95, qualityAdjustment: 1.1 },
];

void test("Homologación de un comparable", () => {
  const h = homologateComparable(comps[1]!);
  near(h.pricePerM2, 1250);
  near(h.totalFactor, 0.94962);
  near(h.homologatedPricePerM2, 1187.025);
  assert.deepEqual(h.warnings, []);
});

void test("Enfoque de mercado: media del $/m² homologado × área del sujeto", () => {
  const r = marketApproach(comps, 110);
  assert.equal(r.count, 3);
  near(r.meanPricePerM2, 1177.8416666666667);
  near(r.medianPricePerM2, 1187.025);
  near(r.stdDevPricePerM2, 25.04621145669209);
  near(r.coefficientOfVariation, 0.021264497738115982);
  near(r.value, 129562.58333333334);
  assert.deepEqual(r.warnings, []);
});

void test("Antes se promediaban precios totales: ahora el área del comparable importa", () => {
  // Un comparable grande y caro no debe arrastrar el valor si su $/m² es igual.
  const r = marketApproach(
    [
      { ...neutral, price: 100000, area: 100 },
      { ...neutral, price: 300000, area: 300 },
      { ...neutral, price: 50000, area: 50 },
    ],
    80,
  );
  near(r.value, 80000);
  near(r.coefficientOfVariation, 0);
});

void test("Comparables excluidos no cuentan", () => {
  const r = marketApproach(
    [...comps, { ...neutral, price: 500000, area: 100, included: false }],
    110,
  );
  assert.equal(r.count, 3);
  near(r.value, 129562.58333333334);
});

void test("Advertencias: menos de 3 comparables, dispersión y factor extremo", () => {
  const r = marketApproach(
    [
      { ...neutral, price: 100000, area: 100 },
      { ...neutral, price: 300000, area: 100, locationAdjustment: 0.6 },
    ],
    100,
  );
  assert.ok(r.warnings.some((w) => w.includes("mínimo recomendado de 3")));
  assert.ok(r.warnings.some((w) => w.includes("Coeficiente de variación")));
  assert.ok(r.warnings.some((w) => w.includes("fuera de 0.7–1.3")));
});

void test("Sin comparables o sin área: no hay valor de mercado (nunca uno inventado)", () => {
  assert.equal(marketApproach([], 100).value, null);
  assert.equal(marketApproach(comps, null).value, null);
});

void test("Área de referencia: terreno para lotes, construcción en los demás", () => {
  assert.equal(subjectReferenceArea({ type: "LAND", landArea: 500, builtArea: 20 }), 500);
  assert.equal(subjectReferenceArea({ type: "HOUSE", landArea: 500, builtArea: 120 }), 120);
  assert.equal(subjectReferenceArea({ type: "HOUSE", builtArea: null }), null);
});

void test("Enfoque de costo con Ross-Heidecke y obras adicionales", () => {
  // Terreno 200 × 300 = 60 000; construcción 120 × 700 = 84 000, depreciada
  // 48,8125 % (30/60 años, regular) = 42 997,50; obras adicionales 5 000.
  const r = costApproach({
    landArea: 200,
    landValuePerM2: 300,
    builtArea: 120,
    constructionCostPerM2: 700,
    depreciationMethod: "Ross-Heidecke",
    chronologicalAge: 30,
    totalUsefulLife: 60,
    conservationState: "REGULAR",
    additionalWorksValue: 5000,
  });
  near(r.landValue, 60000);
  near(r.replacementCostNew, 84000);
  // El porcentaje se redondea a 2 decimales (48,81 %).
  near(r.constructionValue, 84000 * (1 - 0.4881), 1e-6);
  near(r.value, 60000 + 84000 * (1 - 0.4881) + 5000, 1e-6);
  assert.deepEqual(r.warnings, []);
});

void test("Enfoque de costo sin tarifas: advierte en lugar de inventar valores", () => {
  const r = costApproach({
    landArea: 200,
    landValuePerM2: null,
    builtArea: 120,
    constructionCostPerM2: null,
    depreciationMethod: "Ross-Heidecke",
    chronologicalAge: 10,
    totalUsefulLife: 60,
  });
  assert.equal(r.value, null);
  assert.equal(r.warnings.length, 2);
});

void test("Enfoque de renta con vacancia", () => {
  // 1 000 × 12 = 12 000; −5 % vacancia = 11 400; −20 % gastos = 9 120; ÷ 8 %
  const r = incomeApproach({
    monthlyRent: 1000,
    vacancyPercent: 5,
    operatingExpensesPercent: 20,
    capitalizationRate: 8,
  });
  near(r.effectiveGrossIncome, 11400);
  near(r.netOperatingIncome, 9120);
  near(r.value, 114000);
});

void test("Conciliación con pesos del perito y valor de realización", () => {
  const r = reconcile({
    marketValue: 129562.58333333334,
    costValue: 107997.5,
    incomeValue: 114000,
    weights: { market: 60, cost: 30, income: 10 },
    realizationPercent: 80,
  });
  assert.ok(r.ok);
  assert.equal(r.ok && r.finalValue, 121537);
  assert.equal(r.ok && r.realizationValue, 103650);
});

void test("Conciliación: pesos que no suman 100 o sobre enfoques sin valor", () => {
  const bad = reconcile({
    marketValue: null,
    costValue: 100000,
    incomeValue: null,
    weights: { market: 50, cost: 40, income: 0 },
    realizationPercent: 80,
  });
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.errors.some((e) => e.includes("mercado")));
  assert.ok(!bad.ok && bad.errors.some((e) => e.includes("sumar 100")));
});

void test("Conciliación: advierte si los enfoques difieren mucho", () => {
  const r = reconcile({
    marketValue: 100000,
    costValue: 150000,
    incomeValue: null,
    weights: { market: 70, cost: 30, income: 0 },
    realizationPercent: 85,
  });
  assert.ok(r.ok && r.warnings.length === 1);
});

void test("Distancia haversine aproximada (≈ 111 m por milésima de grado de latitud)", () => {
  near(distanceMeters(-0.18, -78.48, -0.181, -78.48), 111.19, 0.05);
});
