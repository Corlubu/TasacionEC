/** Reglas de la agenda de inspecciones (funciones puras, probadas aparte). */

export type Slot = { id?: number; scheduledAt: Date; durationMinutes: number };

export const MIN_DURATION = 15;
export const MAX_DURATION = 8 * 60;
/** Margen de traslado entre dos inspecciones del mismo perito. */
export const TRAVEL_BUFFER_MINUTES = 15;

const end = (s: Slot) => s.scheduledAt.getTime() + s.durationMinutes * 60000;

export function overlaps(a: Slot, b: Slot, bufferMinutes = TRAVEL_BUFFER_MINUTES): boolean {
  const buffer = bufferMinutes * 60000;
  return a.scheduledAt.getTime() < end(b) + buffer && b.scheduledAt.getTime() < end(a) + buffer;
}

/** Primera cita existente que choca con la nueva (ignorando la misma cita). */
export function findConflict(candidate: Slot, existing: Slot[]): Slot | null {
  return (
    existing.find(
      (e) => (candidate.id === undefined || e.id !== candidate.id) && overlaps(candidate, e),
    ) ?? null
  );
}

/** Formato iCalendar (RFC 5545) para añadir la cita al calendario del perito. */
export function toICS(a: {
  id: number;
  scheduledAt: Date;
  durationMinutes: number;
  summary: string;
  location: string;
  description?: string | null;
  domain?: string;
}): string {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const endDate = new Date(a.scheduledAt.getTime() + a.durationMinutes * 60000);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TasacionEC//Agenda//ES",
    "BEGIN:VEVENT",
    `UID:inspeccion-${a.id}@${a.domain ?? "tasacionec"}`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(a.scheduledAt)}`,
    `DTEND:${fmt(endDate)}`,
    `SUMMARY:${esc(a.summary)}`,
    `LOCATION:${esc(a.location)}`,
    ...(a.description ? [`DESCRIPTION:${esc(a.description)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
