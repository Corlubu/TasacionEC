import { z } from "zod";

/**
 * Plantillas de informe: textos institucionales que cambian según el banco o
 * el propósito (alcance, condiciones limitantes, declaración del perito).
 * Las condiciones que dependen de los datos (fecha de inspección, áreas,
 * advertencias de cálculo) las sigue agregando el sistema automáticamente.
 */

export type TemplateSnapshot = {
  templateId: number | null;
  name: string;
  institution: string | null;
  scopeText: string;
  limitingConditions: string[];
  certificationText: string;
  footerText: string | null;
  /** Meses de vigencia del avalúo desde su aprobación. */
  validityMonths: number;
};

export const DEFAULT_TEMPLATE: Omit<TemplateSnapshot, "templateId"> = {
  name: "Plantilla general (sistema)",
  institution: null,
  scopeText:
    "Este avalúo ha sido preparado exclusivamente para {proposito} y no debe ser utilizado para ningún otro propósito sin el consentimiento expreso del perito valuador.",
  limitingConditions: [
    "El perito no es responsable de condiciones ocultas o defectos estructurales que no sean aparentes durante la inspección visual.",
    "No se realizaron pruebas destructivas ni análisis de laboratorio de materiales de construcción.",
    "Se asume que toda la información proporcionada por el cliente, propietario o fuentes oficiales es correcta y confiable.",
    "Se asume que no existen gravámenes, servidumbres o restricciones no divulgadas que afecten el valor de la propiedad.",
    "Se asume que la propiedad cumple con las regulaciones de zonificación y códigos de construcción aplicables.",
    "El valor estimado está basado en las condiciones del mercado a la fecha del avalúo y puede cambiar con el tiempo.",
    "El perito no asume responsabilidad por eventos futuros que puedan afectar el valor de la propiedad.",
  ],
  certificationText:
    "Declaro que he inspeccionado personalmente el inmueble, que los análisis y conclusiones de este informe reflejan mi opinión profesional imparcial, que no tengo interés presente ni futuro en el bien valorado ni relación con las partes, y que mis honorarios no dependen del valor determinado.",
  footerText: null,
  validityMonths: 12,
};

export const PURPOSE_LABELS: Record<string, string> = {
  MORTGAGE_LOAN: "garantía de crédito hipotecario",
  PURCHASE_SALE: "compraventa",
  INSURANCE: "seguros",
  LEGAL_LITIGATION: "procesos judiciales",
  INHERITANCE: "sucesión / herencia",
  ASSET_VALUATION: "valoración de activos",
  OTHER: "otro propósito",
};

export const templateInputSchema = z.object({
  name: z.string().trim().min(3).max(120),
  purpose: z
    .enum([
      "MORTGAGE_LOAN",
      "PURCHASE_SALE",
      "INSURANCE",
      "LEGAL_LITIGATION",
      "INHERITANCE",
      "ASSET_VALUATION",
      "OTHER",
    ])
    .nullable(),
  institution: z.string().trim().max(120).nullable(),
  scopeText: z.string().trim().min(20).max(5000),
  limitingConditions: z.string().trim().min(10).max(20000),
  certificationText: z.string().trim().min(20).max(5000),
  footerText: z.string().trim().max(2000).nullable(),
  validityMonths: z.number().int().min(1).max(36).default(12),
  isDefault: z.boolean(),
});

/** Condiciones guardadas como texto, una por línea. */
export function splitConditions(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-•*\d.)]+\s*/, "").trim())
    .filter((l) => l.length > 0);
}

export function snapshotFromTemplate(
  t: {
    id: number;
    name: string;
    institution: string | null;
    scopeText: string;
    limitingConditions: string;
    certificationText: string;
    footerText: string | null;
    validityMonths?: number | null;
  } | null,
): TemplateSnapshot {
  if (!t) return { templateId: null, ...DEFAULT_TEMPLATE };
  return {
    templateId: t.id,
    name: t.name,
    institution: t.institution,
    scopeText: t.scopeText,
    limitingConditions: splitConditions(t.limitingConditions),
    certificationText: t.certificationText,
    footerText: t.footerText,
    validityMonths: t.validityMonths ?? DEFAULT_TEMPLATE.validityMonths,
  };
}

/** Reemplaza los marcadores admitidos en los textos de la plantilla. */
export function fillPlaceholders(
  text: string,
  values: { proposito: string; institucion: string | null },
): string {
  return text
    .replaceAll("{proposito}", values.proposito)
    .replaceAll("{institucion}", values.institucion ?? "la entidad solicitante");
}
