import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, roleProcedure } from "../main";
import { db } from "~/server/db";
import { DEFAULT_TEMPLATE, templateInputSchema } from "~/server/valuation/templates";

/** Plantillas activas (para elegir al generar) y la general del sistema. */
export const listReportTemplates = protectedProcedure
  .input(z.object({ includeInactive: z.boolean().default(false) }).optional())
  .query(async ({ input, ctx }) => {
    const includeInactive = input?.includeInactive && ctx.user.role === "ADMIN";
    const templates = await db.reportTemplate.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      include: { createdBy: { select: { name: true } } },
    });
    return {
      templates,
      systemDefault: {
        ...DEFAULT_TEMPLATE,
        limitingConditions: DEFAULT_TEMPLATE.limitingConditions.join("\n"),
      },
    };
  });

/** Solo una plantilla predeterminada por propósito (o general). */
async function clearOtherDefaults(
  tx: Pick<typeof db, "reportTemplate">,
  purpose: string | null,
  exceptId?: number,
) {
  await tx.reportTemplate.updateMany({
    where: {
      isDefault: true,
      purpose: (purpose as never) ?? null,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    data: { isDefault: false },
  });
}

export const createReportTemplate = roleProcedure("ADMIN")
  .input(templateInputSchema)
  .mutation(async ({ input, ctx }) => {
    return db.$transaction(async (tx) => {
      if (input.isDefault) await clearOtherDefaults(tx, input.purpose);
      const t = await tx.reportTemplate.create({
        data: { ...input, createdById: ctx.user.id },
      });
      await tx.auditLog.create({
        data: {
          userId: ctx.user.id,
          action: "TEMPLATE_CREATED",
          entity: "ReportTemplate",
          entityId: t.id,
          metadata: JSON.stringify({ name: t.name }),
        },
      });
      return t;
    });
  });

/**
 * Editar una plantilla no altera los informes ya generados: cada informe
 * guarda una copia de los textos al generarse.
 */
export const updateReportTemplate = roleProcedure("ADMIN")
  .input(templateInputSchema.extend({ id: z.number(), active: z.boolean() }))
  .mutation(async ({ input, ctx }) => {
    const { id, ...data } = input;
    const existing = await db.reportTemplate.findUnique({ where: { id } });
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Plantilla no encontrada" });
    }
    if (!data.active) data.isDefault = false;
    return db.$transaction(async (tx) => {
      if (data.isDefault) await clearOtherDefaults(tx, data.purpose, id);
      const t = await tx.reportTemplate.update({ where: { id }, data });
      await tx.auditLog.create({
        data: {
          userId: ctx.user.id,
          action: "TEMPLATE_UPDATED",
          entity: "ReportTemplate",
          entityId: id,
          metadata: JSON.stringify({ name: t.name, active: t.active }),
        },
      });
      return t;
    });
  });
