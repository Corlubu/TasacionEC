import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeValidUntil,
  consentIssue,
  describeSeismicHazard,
  hasPersonalData,
  submissionIssues,
  validityState,
} from "./compliance";
import { snapshotFromTemplate } from "./templates";

void test("NEC-15: factor Z por zona y advertencias por suelo", () => {
  assert.equal(describeSeismicHazard("V", "C")?.z, 0.4);
  assert.equal(describeSeismicHazard("VI", "D")?.hazard, "Muy alta");
  assert.match(describeSeismicHazard("VI", "E")!.warning!, /sismorresistente/);
  assert.match(describeSeismicHazard("II", "F")!.warning!, /geotécnico/);
  assert.equal(describeSeismicHazard("II", "B")?.warning, null);
  assert.equal(describeSeismicHazard("VII", "B"), null);
  assert.equal(describeSeismicHazard(null, null), null);
  assert.equal(describeSeismicHazard("I", "Z")?.soil, null);
});

void test("LOPDP: datos personales exigen consentimiento con titular", () => {
  assert.equal(hasPersonalData({ clientName: "  " }), false);
  assert.equal(hasPersonalData(null, "Juan Pérez"), true);
  assert.equal(consentIssue({ financialInstitution: "Banco" } as never), null);
  assert.match(consentIssue({ clientId: "1712345678" })!, /consentimiento/);
  assert.match(
    consentIssue({ clientId: "1712345678", dataConsentGiven: true, dataConsentBy: " " })!,
    /quién otorgó/,
  );
  assert.equal(
    consentIssue({ clientId: "1712345678", dataConsentGiven: true, dataConsentBy: "María López" }),
    null,
  );
});

void test("vigencia: suma meses y ajusta a fin de mes", () => {
  const d = (s: string) => new Date(`${s}T15:00:00.000Z`);
  assert.equal(computeValidUntil(d("2026-01-31"), 1).toISOString(), "2026-02-28T15:00:00.000Z");
  assert.equal(computeValidUntil(d("2024-02-29"), 12).toISOString(), "2025-02-28T15:00:00.000Z");
  assert.equal(computeValidUntil(d("2026-03-15"), 12).toISOString(), "2027-03-15T15:00:00.000Z");
  assert.equal(computeValidUntil(d("2026-11-30"), 3).toISOString(), "2027-02-28T15:00:00.000Z");
});

void test("vigencia: estados vigente, por vencer y vencido", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  assert.equal(validityState(null, now), null);
  assert.equal(validityState(new Date("2026-12-01T00:00:00Z"), now), "VIGENTE");
  assert.equal(validityState(new Date("2026-06-20T00:00:00Z"), now), "POR_VENCER");
  assert.equal(validityState(new Date("2026-05-31T00:00:00Z"), now), "VENCIDO");
});

void test("declaraciones obligatorias al enviar a revisión", () => {
  assert.equal(submissionIssues(undefined).length, 2);
  assert.equal(submissionIssues({ textsReviewed: true, independence: false }).length, 1);
  assert.deepEqual(submissionIssues({ textsReviewed: true, independence: true }), []);
});

void test("plantilla: la vigencia por defecto es de 12 meses", () => {
  assert.equal(snapshotFromTemplate(null).validityMonths, 12);
  const t = {
    id: 1,
    name: "Banco",
    institution: null,
    scopeText: "x",
    limitingConditions: "a",
    certificationText: "c",
    footerText: null,
  };
  assert.equal(snapshotFromTemplate({ ...t, validityMonths: 6 }).validityMonths, 6);
  assert.equal(snapshotFromTemplate(t).validityMonths, 12);
});
