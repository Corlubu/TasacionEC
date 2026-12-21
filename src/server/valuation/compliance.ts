/**
 * Requisitos normativos del informe que no son cálculos de valor:
 * peligro sísmico NEC-15, consentimiento LOPDP, vigencia del avalúo y
 * declaraciones del perito al enviar a revisión.
 */

// ---------------------------------------------------------------------------
// Peligro sísmico — NEC-SE-DS (Norma Ecuatoriana de la Construcción 2015)
// ---------------------------------------------------------------------------

/** Zonas sísmicas y factor Z (aceleración máxima en roca, fracción de g). */
export const NEC_SEISMIC_ZONES = {
  I: { z: 0.15, hazard: "Intermedia" },
  II: { z: 0.25, hazard: "Alta" },
  III: { z: 0.3, hazard: "Alta" },
  IV: { z: 0.35, hazard: "Alta" },
  V: { z: 0.4, hazard: "Alta" },
  VI: { z: 0.5, hazard: "Muy alta" },
} as const;

export type NecSeismicZone = keyof typeof NEC_SEISMIC_ZONES;
export const NEC_ZONE_KEYS = Object.keys(NEC_SEISMIC_ZONES) as NecSeismicZone[];

/** Tipos de perfil de suelo para el diseño sísmico. */
export const NEC_SOIL_TYPES = {
  A: "Roca competente",
  B: "Roca de rigidez media",
  C: "Suelos muy densos o roca blanda",
  D: "Suelos rígidos",
  E: "Suelos blandos (arcillas de baja rigidez)",
  F: "Suelos que requieren evaluación específica (licuables, turbas, arcillas sensibles)",
} as const;

export type NecSoilType = keyof typeof NEC_SOIL_TYPES;
export const NEC_SOIL_KEYS = Object.keys(NEC_SOIL_TYPES) as NecSoilType[];

export function describeSeismicHazard(
  zone: string | null | undefined,
  soil: string | null | undefined,
): { zone: NecSeismicZone; z: number; hazard: string; soil: string | null; soilLabel: string | null; warning: string | null } | null {
  if (!zone || !(zone in NEC_SEISMIC_ZONES)) return null;
  const key = zone as NecSeismicZone;
  const soilKey = soil && soil in NEC_SOIL_TYPES ? (soil as NecSoilType) : null;
  let warning: string | null = null;
  if (soilKey === "F") {
    warning =
      "Perfil de suelo F: la NEC exige un estudio geotécnico específico; el valor puede verse afectado.";
  } else if (key === "VI" && (soilKey === "E" || soilKey === "D")) {
    warning =
      "Zona de peligro sísmico muy alto sobre suelo blando o rígido: se recomienda verificar el diseño sismorresistente.";
  }
  return {
    zone: key,
    z: NEC_SEISMIC_ZONES[key].z,
    hazard: NEC_SEISMIC_ZONES[key].hazard,
    soil: soilKey,
    soilLabel: soilKey ? NEC_SOIL_TYPES[soilKey] : null,
    warning,
  };
}

// ---------------------------------------------------------------------------
// Consentimiento LOPDP
// ---------------------------------------------------------------------------

export const CONSENT_TEXT_VERSION = "LOPDP-2026-1";

export const CONSENT_TEXT =
  "El titular autoriza el tratamiento de sus datos personales (nombre, identificación, contacto y datos del inmueble) con la única finalidad de elaborar el avalúo solicitado y conservarlo durante el plazo exigido por la normativa, conforme a la Ley Orgánica de Protección de Datos Personales. Puede ejercer sus derechos de acceso, rectificación, eliminación y oposición ante el responsable del tratamiento.";

export const CONSENT_METHODS = {
  WRITTEN: "Formulario firmado",
  DIGITAL: "Aceptación digital",
  BANK_FORM: "Formulario de la entidad financiera",
} as const;

type PersonalDataSource = {
  clientName?: string | null;
  clientId?: string | null;
  clientPhone?: string | null;
  clientEmail?: string | null;
  legalOwnerName?: string | null;
  legalOwnerId?: string | null;
};

/** ¿La solicitud contiene datos de una persona identificable? */
export function hasPersonalData(
  request: PersonalDataSource | null | undefined,
  propertyLegalOwner?: string | null,
): boolean {
  const values = [
    request?.clientName,
    request?.clientId,
    request?.clientPhone,
    request?.clientEmail,
    request?.legalOwnerName,
    request?.legalOwnerId,
    propertyLegalOwner,
  ];
  return values.some((v) => typeof v === "string" && v.trim().length > 0);
}

/** Motivo por el que no se puede emitir el informe, o null si cumple. */
export function consentIssue(
  request: (PersonalDataSource & { dataConsentGiven?: boolean | null; dataConsentBy?: string | null }) | null | undefined,
  propertyLegalOwner?: string | null,
): string | null {
  if (!hasPersonalData(request, propertyLegalOwner)) return null;
  if (!request?.dataConsentGiven) {
    return "La solicitud contiene datos personales sin consentimiento registrado (LOPDP). Regístralo en la pestaña Solicitud de la propiedad.";
  }
  if (!request.dataConsentBy?.trim()) {
    return "Indica quién otorgó el consentimiento para el tratamiento de datos personales.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Vigencia del avalúo
// ---------------------------------------------------------------------------

export const DEFAULT_VALIDITY_MONTHS = 12;

/** Fecha de vencimiento: misma fecha N meses después (ajustada a fin de mes). */
export function computeValidUntil(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export type ValidityState = "VIGENTE" | "POR_VENCER" | "VENCIDO";

/** "Por vencer" cuando quedan 30 días o menos. */
export function validityState(validUntil: Date | null | undefined, now = new Date()): ValidityState | null {
  if (!validUntil) return null;
  const ms = validUntil.getTime() - now.getTime();
  if (ms < 0) return "VENCIDO";
  if (ms <= 30 * 24 * 3600 * 1000) return "POR_VENCER";
  return "VIGENTE";
}

// ---------------------------------------------------------------------------
// Declaraciones al enviar a revisión
// ---------------------------------------------------------------------------

export type SubmissionDeclarations = {
  /** El perito leyó y validó los textos redactados por la IA. */
  textsReviewed: boolean;
  /** Declaración de independencia e imparcialidad. */
  independence: boolean;
};

export const INDEPENDENCE_TEXT =
  "Declaro bajo juramento que no tengo vínculo de parentesco, interés económico ni relación de dependencia con el solicitante, el propietario o la entidad financiera respecto del bien valorado, y que mis honorarios no dependen del valor determinado.";

export function submissionIssues(d: SubmissionDeclarations | null | undefined): string[] {
  const issues: string[] = [];
  if (!d?.textsReviewed) {
    issues.push("Confirma que revisaste los textos redactados por la IA.");
  }
  if (!d?.independence) {
    issues.push("Debes firmar la declaración de independencia.");
  }
  return issues;
}
