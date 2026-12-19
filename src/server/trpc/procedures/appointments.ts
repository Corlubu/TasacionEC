import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import { protectedProcedure, isReviewer, type SessionUser } from "../main";
import { db } from "~/server/db";
import { env } from "~/server/env";
import { MAX_DURATION, MIN_DURATION, findConflict, toICS } from "~/server/agenda";

const appointmentInclude = {
  property: { select: { id: true, address: true, city: true, state: true, type: true, userId: true } },
  appraiser: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.InspectionAppointmentInclude;

const fmtDateTime = (d: Date) =>
  d.toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Guayaquil" });

/** Choque con otra inspección programada del mismo perito. */
async function assertNoConflict(slot: {
  id?: number;
  appraiserId: number;
  scheduledAt: Date;
  durationMinutes: number;
}) {
  const dayMs = 24 * 3600 * 1000;
  const existing = await db.inspectionAppointment.findMany({
    where: {
      appraiserId: slot.appraiserId,
      status: "SCHEDULED",
      scheduledAt: {
        gte: new Date(slot.scheduledAt.getTime() - dayMs),
        lte: new Date(slot.scheduledAt.getTime() + dayMs),
      },
    },
    select: { id: true, scheduledAt: true, durationMinutes: true },
  });
  const conflict = findConflict(slot, existing);
  if (conflict) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `El perito ya tiene una inspección el ${fmtDateTime(conflict.scheduledAt)} (${conflict.durationMinutes} min). Deja al menos 15 minutos de traslado entre visitas.`,
    });
  }
}

function canManage(
  user: SessionUser,
  a: { appraiserId: number; createdById: number },
): boolean {
  return isReviewer(user) || a.appraiserId === user.id || a.createdById === user.id;
}

const scheduleFields = {
  scheduledAt: z.coerce.date(),
  durationMinutes: z.number().int().min(MIN_DURATION).max(MAX_DURATION).default(60),
  contactName: z.string().trim().max(200).optional().nullable(),
  contactPhone: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(5000).optional().nullable(),
};

export const createAppointment = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
      /** Solo un supervisor o administrador puede asignar a otro perito. */
      appraiserId: z.number().optional(),
      ...scheduleFields,
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
      select: { id: true, userId: true, address: true },
    });
    if (!property) throw new TRPCError({ code: "NOT_FOUND", message: "Propiedad no encontrada." });

    const reviewer = isReviewer(ctx.user);
    if (!reviewer && property.userId !== ctx.user.id) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Solo puedes agendar inspecciones de tus propiedades." });
    }
    const appraiserId = input.appraiserId ?? (reviewer ? property.userId : ctx.user.id);
    if (!reviewer && appraiserId !== ctx.user.id) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Solo un supervisor puede asignar la inspección a otro perito." });
    }
    const appraiser = await db.user.findUnique({ where: { id: appraiserId }, select: { id: true } });
    if (!appraiser) throw new TRPCError({ code: "BAD_REQUEST", message: "Perito no encontrado." });

    if (input.scheduledAt.getTime() < Date.now() - 5 * 60000) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "La fecha de la inspección ya pasó." });
    }
    await assertNoConflict({ appraiserId, scheduledAt: input.scheduledAt, durationMinutes: input.durationMinutes });

    const appointment = await db.inspectionAppointment.create({
      data: {
        propertyId: property.id,
        appraiserId,
        createdById: ctx.user.id,
        scheduledAt: input.scheduledAt,
        durationMinutes: input.durationMinutes,
        contactName: input.contactName || null,
        contactPhone: input.contactPhone || null,
        notes: input.notes || null,
      },
      include: appointmentInclude,
    });
    await db.auditLog.create({
      data: {
        userId: ctx.user.id,
        action: "APPOINTMENT_CREATED",
        entity: "InspectionAppointment",
        entityId: appointment.id,
        propertyId: property.id,
        metadata: JSON.stringify({ appraiserId, scheduledAt: input.scheduledAt }),
      },
    });
    return appointment;
  });

export const listAppointments = protectedProcedure
  .input(
    z.object({
      from: z.coerce.date(),
      to: z.coerce.date(),
      appraiserId: z.number().optional(),
      propertyId: z.number().optional(),
      includeCancelled: z.boolean().default(false),
    }),
  )
  .query(async ({ input, ctx }) => {
    const where: Prisma.InspectionAppointmentWhereInput = {
      scheduledAt: { gte: input.from, lt: input.to },
      ...(input.propertyId ? { propertyId: input.propertyId } : {}),
      ...(input.includeCancelled ? {} : { status: { not: "CANCELLED" } }),
    };
    if (isReviewer(ctx.user)) {
      if (input.appraiserId) where.appraiserId = input.appraiserId;
    } else {
      where.OR = [{ appraiserId: ctx.user.id }, { createdById: ctx.user.id }];
    }
    return db.inspectionAppointment.findMany({
      where,
      include: appointmentInclude,
      orderBy: { scheduledAt: "asc" },
    });
  });

export const updateAppointment = protectedProcedure
  .input(
    z.object({
      appointmentId: z.number(),
      scheduledAt: z.coerce.date().optional(),
      durationMinutes: z.number().int().min(MIN_DURATION).max(MAX_DURATION).optional(),
      appraiserId: z.number().optional(),
      status: z.enum(["SCHEDULED", "COMPLETED", "CANCELLED", "NO_SHOW"]).optional(),
      contactName: scheduleFields.contactName,
      contactPhone: scheduleFields.contactPhone,
      notes: scheduleFields.notes,
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const current = await db.inspectionAppointment.findUnique({ where: { id: input.appointmentId } });
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Cita no encontrada." });
    if (!canManage(ctx.user, current)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "No puedes modificar esta cita." });
    }
    if (input.appraiserId !== undefined && input.appraiserId !== current.appraiserId && !isReviewer(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Solo un supervisor puede reasignar la inspección." });
    }
    if (current.status !== "SCHEDULED" && (input.scheduledAt || input.durationMinutes)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Solo se puede reprogramar una cita pendiente." });
    }

    const next = {
      scheduledAt: input.scheduledAt ?? current.scheduledAt,
      durationMinutes: input.durationMinutes ?? current.durationMinutes,
      appraiserId: input.appraiserId ?? current.appraiserId,
      status: input.status ?? current.status,
    };
    const rescheduled =
      next.scheduledAt.getTime() !== current.scheduledAt.getTime() ||
      next.durationMinutes !== current.durationMinutes ||
      next.appraiserId !== current.appraiserId;
    if (rescheduled && next.status === "SCHEDULED") {
      if (next.scheduledAt.getTime() < Date.now() - 5 * 60000) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "La nueva fecha ya pasó." });
      }
      await assertNoConflict({ id: current.id, ...next });
    }
    if (next.status === "COMPLETED" && current.status !== "COMPLETED" && current.scheduledAt.getTime() > Date.now() + 3600000) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede marcar como realizada una inspección futura." });
    }

    const completing = next.status === "COMPLETED" && current.status !== "COMPLETED";
    const appointment = await db.$transaction(async (tx) => {
      const updated = await tx.inspectionAppointment.update({
        where: { id: current.id },
        data: {
          ...next,
          contactName: input.contactName === undefined ? undefined : input.contactName || null,
          contactPhone: input.contactPhone === undefined ? undefined : input.contactPhone || null,
          notes: input.notes === undefined ? undefined : input.notes || null,
          completedAt: completing ? new Date() : next.status === "COMPLETED" ? undefined : null,
        },
        include: appointmentInclude,
      });
      // La inspección realizada fija la fecha de inspección del inmueble si
      // aún no estaba registrada.
      if (completing) {
        await tx.property.updateMany({
          where: { id: current.propertyId, inspectionDate: null },
          data: { inspectionDate: current.scheduledAt },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: ctx.user.id,
          action: completing ? "APPOINTMENT_COMPLETED" : rescheduled ? "APPOINTMENT_RESCHEDULED" : "APPOINTMENT_UPDATED",
          entity: "InspectionAppointment",
          entityId: current.id,
          propertyId: current.propertyId,
          changes: JSON.stringify({
            from: { scheduledAt: current.scheduledAt, status: current.status, appraiserId: current.appraiserId },
            to: next,
          }),
        },
      });
      return updated;
    });
    return appointment;
  });

/** Archivo .ics para añadir la cita a Google Calendar, Outlook, etc. */
export const getAppointmentIcs = protectedProcedure
  .input(z.object({ appointmentId: z.number() }))
  .query(async ({ input, ctx }) => {
    const a = await db.inspectionAppointment.findUnique({
      where: { id: input.appointmentId },
      include: appointmentInclude,
    });
    if (!a) throw new TRPCError({ code: "NOT_FOUND", message: "Cita no encontrada." });
    if (!canManage(ctx.user, a)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "No puedes ver esta cita." });
    }
    const domain = env.BASE_URL ? new URL(env.BASE_URL).hostname : undefined;
    return {
      fileName: `inspeccion-${a.id}.ics`,
      content: toICS({
        id: a.id,
        scheduledAt: a.scheduledAt,
        durationMinutes: a.durationMinutes,
        summary: `Inspección de avalúo — ${a.property.address}`,
        location: `${a.property.address}, ${a.property.city}, ${a.property.state}`,
        description: [
          a.contactName ? `Contacto: ${a.contactName}` : null,
          a.contactPhone ? `Teléfono: ${a.contactPhone}` : null,
          a.notes,
        ]
          .filter(Boolean)
          .join("\n"),
        domain,
      }),
    };
  });

/** Peritos a los que un supervisor puede asignar inspecciones. */
export const listAssignableAppraisers = protectedProcedure.query(async ({ ctx }) => {
  if (!isReviewer(ctx.user)) return [{ id: ctx.user.id, name: ctx.user.name }];
  return db.user.findMany({
    where: { role: { in: ["APPRAISER", "SUPERVISOR"] } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
});
