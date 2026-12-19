import { test } from "node:test";
import assert from "node:assert/strict";
import { findConflict, overlaps, toICS } from "./agenda";

const slot = (hhmm: string, minutes: number, id?: number) => ({
  id,
  scheduledAt: new Date(`2026-07-01T${hhmm}:00Z`),
  durationMinutes: minutes,
});

void test("agenda: choques con margen de traslado de 15 minutos", () => {
  assert.equal(overlaps(slot("09:00", 60), slot("10:00", 60)), true); // sin margen
  assert.equal(overlaps(slot("09:00", 60), slot("10:15", 60)), false);
  assert.equal(overlaps(slot("10:15", 60), slot("09:00", 60)), false);
  assert.equal(overlaps(slot("09:00", 60), slot("09:30", 30)), true);
  assert.equal(overlaps(slot("09:00", 60), slot("10:00", 60), 0), false);
});

void test("agenda: una cita no choca consigo misma al reprogramarla", () => {
  const existing = [slot("09:00", 60, 1), slot("14:00", 90, 2)];
  assert.equal(findConflict(slot("09:30", 60, 1), existing), null);
  assert.equal(findConflict(slot("15:00", 60), existing)?.id, 2);
  assert.equal(findConflict(slot("11:00", 60), existing), null);
});

void test("agenda: iCalendar válido y con caracteres escapados", () => {
  const ics = toICS({
    id: 7,
    scheduledAt: new Date("2026-07-01T14:00:00Z"),
    durationMinutes: 90,
    summary: "Inspección; Casa, norte",
    location: "Av. Amazonas N24-03, Quito",
    description: "Contacto: Ana\nTel: 099",
    domain: "tasacion.example",
  });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20260701T140000Z\r\n/);
  assert.match(ics, /DTEND:20260701T153000Z\r\n/);
  assert.match(ics, /SUMMARY:Inspección\\; Casa\\, norte\r\n/);
  assert.match(ics, /DESCRIPTION:Contacto: Ana\\nTel: 099\r\n/);
  assert.match(ics, /UID:inspeccion-7@tasacion.example/);
});
