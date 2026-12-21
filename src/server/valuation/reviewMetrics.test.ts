import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReviewCycles, computeReviewMetrics, type ReviewEvent } from "./reviewMetrics";

const t0 = new Date("2026-06-01T08:00:00Z").getTime();
const at = (hours: number) => new Date(t0 + hours * 3600 * 1000);
const ev = (reportId: number, action: string, userId: number, hours: number): ReviewEvent => ({
  reportId,
  action,
  userId,
  timestamp: at(hours),
});

// Perito 1 y 2; revisores 10 y 11.
const events: ReviewEvent[] = [
  // Informe 1: rechazado a las 30 h, reenviado y aprobado 10 h después.
  ev(1, "REPORT_PENDING_APPROVAL", 1, 0),
  ev(1, "REPORT_REJECTED", 10, 30),
  ev(1, "REPORT_PENDING_APPROVAL", 1, 40),
  ev(1, "REPORT_APPROVED", 11, 50),
  // Informe 2: aprobado a las 60 h (fuera de un SLA de 48 h).
  ev(2, "REPORT_PENDING_APPROVAL", 2, 5),
  ev(2, "REPORT_APPROVED", 10, 65),
  // Informe 3: retirado por el perito (no cuenta como resuelto).
  ev(3, "REPORT_PENDING_APPROVAL", 2, 10),
  ev(3, "REPORT_DRAFT", 2, 12),
  // Informe 4: pendiente desde la hora 20.
  ev(4, "REPORT_PENDING_APPROVAL", 1, 20),
  // Informe 5: pendiente desde la hora 90.
  ev(5, "REPORT_PENDING_APPROVAL", 2, 90),
];

void test("ciclos de revisión a partir de la bitácora", () => {
  const cycles = buildReviewCycles([...events].reverse());
  assert.equal(cycles.length, 6);
  const r1 = cycles.filter((c) => c.reportId === 1);
  assert.deepEqual(r1.map((c) => c.outcome), ["REJECTED", "APPROVED"]);
  assert.equal(r1[1]!.reviewerId, 11);
  assert.equal(cycles.find((c) => c.reportId === 3)!.outcome, "WITHDRAWN");
  assert.equal(cycles.find((c) => c.reportId === 4)!.closedAt, null);
});

void test("métricas SLA: cola, tiempos, tasas por perito y revisor", () => {
  const m = computeReviewMetrics(buildReviewCycles(events), {
    now: at(100),
    since: at(-1),
    slaHours: 48,
  });
  // Pendientes: informe 4 (80 h, vencido) e informe 5 (10 h).
  assert.equal(m.pending.total, 2);
  assert.equal(m.pending.overdue, 1);
  assert.equal(m.pending.oldestHours, 80);
  assert.equal(m.pending.items[0]!.reportId, 4);
  // Resueltos: 30 h (rechazo), 10 h y 60 h (aprobados).
  assert.equal(m.decided.total, 3);
  assert.equal(m.decided.approved, 2);
  assert.equal(m.decided.rejected, 1);
  assert.equal(m.decided.rejectionRate, 33.3);
  assert.equal(m.decided.avgHours, 33.3);
  assert.equal(m.decided.medianHours, 30);
  assert.equal(m.decided.withinSlaRate, 66.7);
  const p1 = m.byAppraiser.find((r) => r.userId === 1)!;
  assert.deepEqual(
    { submitted: p1.submitted, approved: p1.approved, rejected: p1.rejected, pending: p1.pending },
    { submitted: 3, approved: 1, rejected: 1, pending: 1 },
  );
  assert.equal(p1.rejectionRate, 50);
  const r10 = m.byReviewer.find((r) => r.userId === 10)!;
  assert.equal(r10.decided, 2);
  assert.equal(r10.avgHours, 45);
  assert.equal(r10.withinSlaRate, 50);
});

void test("métricas: el periodo filtra los resueltos, no la cola", () => {
  const m = computeReviewMetrics(buildReviewCycles(events), {
    now: at(100),
    since: at(55),
    slaHours: 48,
  });
  assert.equal(m.decided.total, 1); // solo el informe 2 (cerrado a las 65 h)
  assert.equal(m.pending.total, 2);
  assert.equal(m.pending.dueSoon, 0);
});
