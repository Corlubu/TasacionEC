import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReportStatus } from "@prisma/client";
import { checkReportTransition } from "./reportWorkflow";

const author = { id: 1, role: "APPRAISER" as const };
const otherAppraiser = { id: 2, role: "APPRAISER" as const };
const supervisor = { id: 3, role: "SUPERVISOR" as const };
const adminAuthor = { id: 1, role: "ADMIN" as const };

const check = (
  actor: { id: number; role: "APPRAISER" | "SUPERVISOR" | "ADMIN" },
  from: ReportStatus,
  to: ReportStatus,
  rejectionReason?: string,
) => checkReportTransition({ actor, authorId: 1, from, to, rejectionReason });

void test("El autor envía a revisión", () => {
  assert.equal(check(author, "DRAFT", "PENDING_APPROVAL").ok, true);
  assert.equal(check(author, "REJECTED", "PENDING_APPROVAL").ok, true);
});

void test("Otro perito no puede enviar ni retirar un informe ajeno", () => {
  assert.equal(check(otherAppraiser, "DRAFT", "PENDING_APPROVAL").ok, false);
  assert.equal(check(otherAppraiser, "PENDING_APPROVAL", "DRAFT").ok, false);
});

void test("Un perito no puede aprobar (vulnerabilidad anterior)", () => {
  const r = check(otherAppraiser, "PENDING_APPROVAL", "APPROVED");
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "FORBIDDEN");
});

void test("Nadie aprueba su propio informe, ni siquiera un ADMIN", () => {
  assert.equal(check(author, "PENDING_APPROVAL", "APPROVED").ok, false);
  assert.equal(check(adminAuthor, "PENDING_APPROVAL", "APPROVED").ok, false);
});

void test("Un supervisor aprueba un informe pendiente ajeno", () => {
  assert.equal(check(supervisor, "PENDING_APPROVAL", "APPROVED").ok, true);
});

void test("No se puede aprobar sin pasar por revisión", () => {
  assert.equal(check(supervisor, "DRAFT", "APPROVED").ok, false);
});

void test("El rechazo exige motivo", () => {
  assert.equal(check(supervisor, "PENDING_APPROVAL", "REJECTED").ok, false);
  assert.equal(check(supervisor, "PENDING_APPROVAL", "REJECTED", "  ").ok, false);
  assert.equal(
    check(supervisor, "PENDING_APPROVAL", "REJECTED", "Faltan comparables").ok,
    true,
  );
});

void test("Un informe aprobado es definitivo", () => {
  assert.equal(check(supervisor, "APPROVED", "REJECTED", "x").ok, false);
  assert.equal(check(author, "APPROVED", "DRAFT").ok, false);
});

void test("Un informe en generación no admite cambios", () => {
  assert.equal(check(author, "GENERATING", "PENDING_APPROVAL").ok, false);
});
