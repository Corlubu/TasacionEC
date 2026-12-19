import { z } from "zod";
import { roleProcedure } from "../main";
import { db } from "~/server/db";
import { env } from "~/server/env";
import {
  buildReviewCycles,
  computeReviewMetrics,
} from "~/server/valuation/reviewMetrics";

const REVIEW_ACTIONS = [
  "REPORT_PENDING_APPROVAL",
  "REPORT_APPROVED",
  "REPORT_REJECTED",
  "REPORT_DRAFT",
];

/**
 * Panel del supervisor: cola pendiente con antigüedad frente al SLA, tiempos
 * de respuesta y tasa de rechazo por perito y por revisor.
 */
export const getReviewMetrics = roleProcedure("ADMIN", "SUPERVISOR")
  .input(z.object({ days: z.number().int().min(1).max(365).default(30) }))
  .query(async ({ input }) => {
    const now = new Date();
    const since = new Date(now.getTime() - input.days * 24 * 3600 * 1000);

    // Se leen los eventos de los informes con actividad en el periodo o que
    // siguen pendientes (su envío puede ser anterior al periodo).
    const pendingIds = (
      await db.valuationReport.findMany({
        where: { status: "PENDING_APPROVAL" },
        select: { id: true },
      })
    ).map((r) => r.id);
    const activeIds = (
      await db.auditLog.findMany({
        where: { action: { in: REVIEW_ACTIONS }, timestamp: { gte: since }, reportId: { not: null } },
        select: { reportId: true },
        distinct: ["reportId"],
      })
    ).map((r) => r.reportId!);
    const reportIds = [...new Set([...pendingIds, ...activeIds])];

    const events = await db.auditLog.findMany({
      where: { action: { in: REVIEW_ACTIONS }, reportId: { in: reportIds } },
      select: { reportId: true, action: true, userId: true, timestamp: true },
      orderBy: { timestamp: "asc" },
    });
    const cycles = buildReviewCycles(
      events.map((e) => ({ ...e, reportId: e.reportId! })),
    ).filter(
      // Un informe pendiente sin evento de envío (datos antiguos) no se mide.
      (c) => c.closedAt !== null || pendingIds.includes(c.reportId),
    );
    const metrics = computeReviewMetrics(cycles, {
      now,
      since,
      slaHours: env.REVIEW_SLA_HOURS,
    });

    const userIds = new Set<number>([
      ...metrics.byAppraiser.map((r) => r.userId),
      ...metrics.byReviewer.map((r) => r.userId),
    ]);
    const users = await db.user.findMany({
      where: { id: { in: [...userIds] } },
      select: { id: true, name: true },
    });
    const name = (id: number) => users.find((u) => u.id === id)?.name ?? `Usuario ${id}`;

    const pendingReports = await db.valuationReport.findMany({
      where: { id: { in: metrics.pending.items.map((i) => i.reportId) } },
      select: {
        id: true,
        version: true,
        user: { select: { name: true } },
        property: { select: { id: true, address: true, city: true } },
      },
    });

    return {
      days: input.days,
      slaHours: metrics.slaHours,
      pending: {
        ...metrics.pending,
        items: metrics.pending.items.map((i) => {
          const r = pendingReports.find((p) => p.id === i.reportId);
          return {
            ...i,
            version: r?.version ?? null,
            appraiser: r?.user.name ?? null,
            propertyId: r?.property.id ?? null,
            address: r ? `${r.property.address}, ${r.property.city}` : null,
          };
        }),
      },
      decided: metrics.decided,
      byAppraiser: metrics.byAppraiser.map((r) => ({ ...r, name: name(r.userId) })),
      byReviewer: metrics.byReviewer.map((r) => ({ ...r, name: name(r.userId) })),
    };
  });
