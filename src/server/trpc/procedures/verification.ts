import { z } from "zod";
import { baseProcedure } from "../main";
import { db } from "~/server/db";
import { normalizeVerificationCode } from "~/server/valuation/seal";
import { validityState } from "~/server/valuation/compliance";

const TYPE_LABELS: Record<string, string> = {
  HOUSE: "Casa",
  APARTMENT: "Departamento",
  COMMERCIAL: "Local comercial",
  LAND: "Terreno",
  INDUSTRIAL: "Industrial",
};

/**
 * Verificación pública (sin sesión) de un informe aprobado, para bancos,
 * juzgados o clientes que recibieron el PDF. Solo expone lo necesario para
 * comprobar autenticidad e integridad: no la dirección ni datos del cliente.
 * El código tiene ~59 bits aleatorios, por lo que no se puede adivinar.
 */
export const verifyReport = baseProcedure
  .input(z.object({ code: z.string().max(40) }))
  .query(async ({ input }) => {
    const code = normalizeVerificationCode(input.code);
    if (!code) return { found: false as const };

    const report = await db.valuationReport.findUnique({
      where: { verificationCode: code },
      select: {
        id: true,
        version: true,
        status: true,
        finalValue: true,
        approvedAt: true,
        approvedBy: true,
        validUntil: true,
        supersededAt: true,
        sealedPdfHash: true,
        signedPdfHash: true,
        signedAt: true,
        user: {
          select: { name: true, professionalTitle: true, professionalRegistry: true },
        },
        property: { select: { type: true, city: true, state: true } },
        nextVersions: {
          where: { status: "APPROVED" },
          select: { id: true, version: true, verificationCode: true },
        },
      },
    });
    if (!report || report.status !== "APPROVED") return { found: false as const };

    const approver = report.approvedBy
      ? await db.user.findUnique({
          where: { id: report.approvedBy },
          select: { name: true, professionalTitle: true },
        })
      : null;

    const replacement = report.nextVersions[0] ?? null;
    return {
      found: true as const,
      code,
      reportId: report.id,
      version: report.version,
      finalValue: report.finalValue,
      approvedAt: report.approvedAt,
      validUntil: report.validUntil,
      validity: validityState(report.validUntil),
      superseded: !!report.supersededAt,
      supersededAt: report.supersededAt,
      replacement,
      appraiser: [report.user.professionalTitle, report.user.name].filter(Boolean).join(" "),
      appraiserRegistry: report.user.professionalRegistry,
      approver: approver
        ? [approver.professionalTitle, approver.name].filter(Boolean).join(" ")
        : null,
      property: {
        type: TYPE_LABELS[report.property.type] ?? report.property.type,
        city: report.property.city,
        state: report.property.state,
      },
      sealedPdfHash: report.sealedPdfHash,
      signedPdfHash: report.signedPdfHash,
      signedAt: report.signedAt,
    };
  });
