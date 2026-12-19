import { z } from "zod";
import ExcelJS from "exceljs";
import type { Prisma } from "@prisma/client";
import { protectedProcedure, isReviewer } from "../main";
import { db } from "~/server/db";
import { validityState } from "~/server/valuation/compliance";

const STATUS_LABELS: Record<string, string> = {
  GENERATING: "Generando",
  DRAFT: "Borrador",
  PENDING_APPROVAL: "En revisión",
  APPROVED: "Aprobado",
  REJECTED: "Rechazado",
};
const TYPE_LABELS: Record<string, string> = {
  HOUSE: "Casa",
  APARTMENT: "Departamento",
  COMMERCIAL: "Comercial",
  LAND: "Terreno",
  INDUSTRIAL: "Industrial",
};
const VALIDITY_LABELS: Record<string, string> = {
  VIGENTE: "Vigente",
  POR_VENCER: "Por vencer",
  VENCIDO: "Vencido",
};

/**
 * Exporta los informes a Excel. Un perito exporta los suyos; un supervisor o
 * administrador, los de toda la empresa. No incluye datos personales del
 * cliente (cédula, teléfono, correo) para limitar su circulación (LOPDP).
 */
export const exportReportsXlsx = protectedProcedure
  .input(
    z.object({
      status: z.enum(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"]).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const where: Prisma.ValuationReportWhereInput = {
      status: input.status ?? { not: "GENERATING" },
      ...(isReviewer(ctx.user) ? {} : { userId: ctx.user.id }),
      ...(input.from || input.to
        ? { createdAt: { ...(input.from ? { gte: input.from } : {}), ...(input.to ? { lt: input.to } : {}) } }
        : {}),
    };
    const reports = await db.valuationReport.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 10000,
      select: {
        id: true,
        version: true,
        status: true,
        createdAt: true,
        submittedAt: true,
        approvedAt: true,
        validUntil: true,
        supersededAt: true,
        verificationCode: true,
        marketValue: true,
        costValue: true,
        incomeValue: true,
        finalValue: true,
        realizationValue: true,
        marketWeight: true,
        costWeight: true,
        incomeWeight: true,
        depreciationMethod: true,
        signedAt: true,
        user: { select: { name: true } },
        property: {
          select: {
            id: true,
            address: true,
            city: true,
            state: true,
            type: true,
            landArea: true,
            builtArea: true,
            necSeismicZone: true,
            valuationRequest: { select: { financialInstitution: true, purpose: true } },
          },
        },
      },
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = "TasacionEC";
    wb.created = new Date();
    const ws = wb.addWorksheet("Informes", { views: [{ state: "frozen", ySplit: 1 }] });
    const usd = '"$"#,##0';
    const date = "dd/mm/yyyy";
    ws.columns = [
      { header: "N.º informe", key: "id", width: 11 },
      { header: "Versión", key: "version", width: 9 },
      { header: "Estado", key: "status", width: 13 },
      { header: "Vigencia", key: "validity", width: 12 },
      { header: "Creado", key: "createdAt", width: 12, style: { numFmt: date } },
      { header: "Enviado a revisión", key: "submittedAt", width: 12, style: { numFmt: date } },
      { header: "Aprobado", key: "approvedAt", width: 12, style: { numFmt: date } },
      { header: "Vence", key: "validUntil", width: 12, style: { numFmt: date } },
      { header: "Firmado", key: "signedAt", width: 12, style: { numFmt: date } },
      { header: "Código de verificación", key: "code", width: 22 },
      { header: "Perito", key: "appraiser", width: 24 },
      { header: "Entidad", key: "institution", width: 22 },
      { header: "Tipo", key: "type", width: 13 },
      { header: "Dirección", key: "address", width: 36 },
      { header: "Ciudad", key: "city", width: 14 },
      { header: "Provincia", key: "state", width: 14 },
      { header: "Terreno m²", key: "landArea", width: 11, style: { numFmt: "#,##0.00" } },
      { header: "Construcción m²", key: "builtArea", width: 13, style: { numFmt: "#,##0.00" } },
      { header: "Zona NEC", key: "nec", width: 9 },
      { header: "Valor mercado", key: "marketValue", width: 14, style: { numFmt: usd } },
      { header: "Valor costo", key: "costValue", width: 14, style: { numFmt: usd } },
      { header: "Valor renta", key: "incomeValue", width: 14, style: { numFmt: usd } },
      { header: "Pesos M/C/R %", key: "weights", width: 13 },
      { header: "Valor final", key: "finalValue", width: 14, style: { numFmt: usd } },
      { header: "Valor realización", key: "realizationValue", width: 15, style: { numFmt: usd } },
      { header: "Depreciación", key: "depreciation", width: 14 },
    ];
    for (const r of reports) {
      const validity = r.supersededAt ? "Reemplazado" : VALIDITY_LABELS[validityState(r.validUntil) ?? ""] ?? "";
      ws.addRow({
        id: r.id,
        version: r.version,
        status: STATUS_LABELS[r.status] ?? r.status,
        validity,
        createdAt: r.createdAt,
        submittedAt: r.submittedAt,
        approvedAt: r.approvedAt,
        validUntil: r.validUntil,
        signedAt: r.signedAt,
        code: r.verificationCode,
        appraiser: r.user.name,
        institution: r.property.valuationRequest?.financialInstitution ?? "",
        type: TYPE_LABELS[r.property.type] ?? r.property.type,
        address: r.property.address,
        city: r.property.city,
        state: r.property.state,
        landArea: r.property.landArea,
        builtArea: r.property.builtArea,
        nec: r.property.necSeismicZone ?? "",
        marketValue: r.marketValue,
        costValue: r.costValue,
        incomeValue: r.incomeValue,
        weights: [r.marketWeight, r.costWeight, r.incomeWeight].map((w) => w ?? 0).join(" / "),
        finalValue: r.finalValue,
        realizationValue: r.realizationValue,
        depreciation: r.depreciationMethod ?? "",
      });
    }
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E40AF" } };
    header.alignment = { vertical: "middle", wrapText: true };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };

    // Hoja resumen por estado.
    const summary = wb.addWorksheet("Resumen");
    summary.columns = [
      { header: "Estado", key: "status", width: 16 },
      { header: "Informes", key: "count", width: 10 },
      { header: "Suma valor final", key: "sum", width: 18, style: { numFmt: usd } },
    ];
    for (const status of Object.keys(STATUS_LABELS)) {
      const rows = reports.filter((r) => r.status === status);
      if (!rows.length) continue;
      summary.addRow({
        status: STATUS_LABELS[status],
        count: rows.length,
        sum: rows.reduce((s, r) => s + (r.finalValue ?? 0), 0),
      });
    }
    summary.getRow(1).font = { bold: true };

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await db.auditLog.create({
      data: {
        userId: ctx.user.id,
        action: "REPORTS_EXPORTED",
        entity: "ValuationReport",
        entityId: 0,
        metadata: JSON.stringify({ filters: input, rows: reports.length }),
      },
    });
    const stamp = new Date().toISOString().slice(0, 10);
    return {
      fileName: `informes-tasacionec-${stamp}.xlsx`,
      base64: buffer.toString("base64"),
      rows: reports.length,
    };
  });
