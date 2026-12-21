import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculateDepreciation,
  depreciatedValue,
  determineTotalUsefulLife,
} from "./depreciation";

const rh = (age: number, life: number, state: string) =>
  calculateDepreciation({
    method: "Ross-Heidecke",
    chronologicalAge: age,
    totalUsefulLife: life,
    conservationState: state,
  });

void test("Ross-Heidecke: 30 de 60 años, estado regular (caso calculado a mano)", () => {
  // Kr = ½(0.5 + 0.25) = 0.375 ; D = 0.375 + 0.625 × 0.181 = 0.488125
  const r = rh(30, 60, "REGULAR");
  assert.equal(r.depreciationPercent, 48.81);
  assert.equal(r.remainingUsefulLife, 30);
});

void test("Ross-Heidecke: 10 de 50 años, estado bueno", () => {
  // Kr = ½(0.2 + 0.04) = 0.12 ; D = 0.12 + 0.88 × 0.0252 = 0.142176
  assert.equal(rh(10, 50, "GOOD").depreciationPercent, 14.22);
});

void test("Ross-Heidecke: estado excelente sigue depreciando por edad (regresión)", () => {
  // La versión anterior devolvía 0 % para EXCELLENT a cualquier edad.
  assert.equal(rh(30, 60, "EXCELLENT").depreciationPercent, 37.5);
});

void test("Ross-Heidecke: construcción nueva en mal estado", () => {
  assert.equal(rh(0, 60, "POOR").depreciationPercent, 52.6);
  assert.equal(rh(0, 60, "EXCELLENT").depreciationPercent, 0);
});

void test("Ross-Heidecke: edad igual o mayor que la vida útil = 100 %", () => {
  assert.equal(rh(60, 60, "GOOD").depreciationPercent, 100);
  assert.equal(rh(90, 60, "GOOD").depreciationPercent, 100);
  assert.equal(rh(90, 60, "GOOD").remainingUsefulLife, 0);
});

void test("Ross-Heidecke: estado desconocido se trata como regular", () => {
  assert.equal(
    rh(30, 60, "???").depreciationPercent,
    rh(30, 60, "REGULAR").depreciationPercent,
  );
});

void test("Edad negativa (año de construcción futuro) se acota a 0", () => {
  assert.equal(rh(-3, 60, "EXCELLENT").depreciationPercent, 0);
});

void test("Lineal: 10 de 50 años = 20 %", () => {
  const r = calculateDepreciation({
    method: "Lineal",
    chronologicalAge: 10,
    totalUsefulLife: 50,
  });
  assert.equal(r.depreciationPercent, 20);
  assert.equal(r.remainingUsefulLife, 40);
});

void test("Vida útil cero es un error, no un 100 % silencioso", () => {
  assert.throws(() => rh(10, 0, "GOOD"));
});

void test("Valor depreciado con y sin valor residual", () => {
  assert.deepEqual(depreciatedValue(100000, 48.8125), {
    depreciationAmount: 48812.5,
    currentValue: 51187.5,
  });
  // VA = 100000 − 90000 × 0.488125
  assert.equal(depreciatedValue(100000, 48.8125, 10).currentValue, 56068.75);
});

void test("Vida útil: adobe y bahareque se leen de la mampostería", () => {
  assert.equal(determineTotalUsefulLife("HOUSE", "REINFORCED_CONCRETE"), 60);
  assert.equal(determineTotalUsefulLife("HOUSE", "MASONRY", "ADOBE"), 35);
  assert.equal(determineTotalUsefulLife("INDUSTRIAL", "WOOD", "BAHAREQUE"), 20);
});
