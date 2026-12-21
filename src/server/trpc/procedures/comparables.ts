import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  ComparableSourceType,
  ConservationState,
  PropertyType,
} from "@prisma/client";
import { protectedProcedure, isReviewer, type SessionUser } from "../main";
import { db } from "~/server/db";
import {
  distanceMeters,
  FACTOR_LIMITS,
  homologateComparable,
  marketApproach,
  subjectReferenceArea,
} from "~/server/valuation/engine";

const factor = z
  .number()
  .min(FACTOR_LIMITS.min, `Cada factor debe estar entre ${FACTOR_LIMITS.min} y ${FACTOR_LIMITS.max}.`)
  .max(FACTOR_LIMITS.max, `Cada factor debe estar entre ${FACTOR_LIMITS.min} y ${FACTOR_LIMITS.max}.`)
  .default(1);

const comparableFields = z.object({
  address: z.string().trim().min(3, "La dirección es obligatoria."),
  source: z.string().trim().min(2, "Indica la fuente (portal, corredor, etc.)."),
  sourceUrl: z.string().trim().url("URL inválida").optional().or(z.literal("")),
  sourceType: z.nativeEnum(ComparableSourceType).default("OFFER"),
  contactInfo: z.string().trim().max(200).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  distance: z.number().nonnegative().optional(),
  propertyType: z.nativeEnum(PropertyType).optional(),
  price: z.number().positive("El precio debe ser mayor que cero."),
  area: z.number().positive("El área debe ser mayor que cero."),
  landArea: z.number().positive().optional(),
  bedrooms: z.number().int().nonnegative().optional(),
  bathrooms: z.number().int().nonnegative().optional(),
  yearBuilt: z.number().int().min(1800).max(2100).optional(),
  conservationState: z.nativeEnum(ConservationState).optional(),
  negotiationFactor: factor,
  locationAdjustment: factor,
  sizeAdjustment: factor,
  ageAdjustment: factor,
  qualityAdjustment: factor,
  otherAdjustment: factor,
  adjustmentNotes: z.string().trim().max(2000).optional(),
  included: z.boolean().default(true),
  listingDate: z.date().optional(),
});

type ComparableFields = z.infer<typeof comparableFields>;

/** Lectura: autor o revisor. Escritura: solo el autor y con el avalúo abierto. */
async function loadProperty(
  user: SessionUser,
  propertyId: number,
  mode: "read" | "write",
) {
  const property = await db.property.findUnique({ where: { id: propertyId } });
  if (!property) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Inmueble no encontrado." });
  }
  const isOwner = property.userId === user.id;
  if (mode === "read" && !isOwner && !isReviewer(user)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Acceso denegado." });
  }
  if (mode === "write") {
    if (!isOwner) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Solo el perito a cargo puede modificar los comparables.",
      });
    }
    if (property.status === "COMPLETED" || property.status === "ARCHIVED") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "El avalúo está finalizado: los comparables ya no se pueden modificar.",
      });
    }
  }
  return property;
}

function toData(
  input: ComparableFields,
  subject: { latitude: number; longitude: number },
) {
  let distance = input.distance;
  if (input.latitude !== undefined && input.longitude !== undefined) {
    distance = distanceMeters(
      subject.latitude,
      subject.longitude,
      input.latitude,
      input.longitude,
    );
  }
  if (distance === undefined) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Indica las coordenadas del comparable o su distancia al inmueble.",
    });
  }

  const h = homologateComparable(input);
  return {
    ...input,
    sourceUrl: input.sourceUrl || null,
    distance: Math.round(distance),
    pricePerM2: h.pricePerM2,
    homologatedPricePerM2: h.homologatedPricePerM2,
    adjustedPrice: h.homologatedPricePerM2 * input.area,
  };
}

async function audit(
  userId: number,
  action: string,
  comparableId: number,
  propertyId: number,
  changes?: unknown,
) {
  await db.auditLog.create({
    data: {
      userId,
      action,
      entity: "Comparable",
      entityId: comparableId,
      propertyId,
      changes: changes ? JSON.stringify(changes) : null,
    },
  });
}

export const getComparables = protectedProcedure
  .input(z.object({ propertyId: z.number() }))
  .query(async ({ input, ctx }) => {
    const property = await loadProperty(ctx.user, input.propertyId, "read");
    const comparables = await db.comparable.findMany({
      where: { propertyId: property.id },
      orderBy: [{ included: "desc" }, { distance: "asc" }],
    });
    const subjectArea = subjectReferenceArea(property);
    const market = marketApproach(
      comparables.map((c) => ({ ...c, id: c.id })),
      subjectArea,
    );
    const byId = new Map(market.comparables.map((m) => [m.id, m]));
    return {
      canEdit:
        property.userId === ctx.user.id &&
        property.status !== "COMPLETED" &&
        property.status !== "ARCHIVED",
      subject: {
        type: property.type,
        referenceArea: subjectArea,
        referenceAreaLabel:
          property.type === "LAND" ? "área de terreno" : "área construida",
      },
      comparables: comparables.map((c) => ({
        ...c,
        totalFactor: byId.get(c.id)?.totalFactor ?? 1,
        warnings: byId.get(c.id)?.warnings ?? [],
      })),
      market: {
        count: market.count,
        meanPricePerM2: market.meanPricePerM2,
        medianPricePerM2: market.medianPricePerM2,
        stdDevPricePerM2: market.stdDevPricePerM2,
        coefficientOfVariation: market.coefficientOfVariation,
        minPricePerM2: market.minPricePerM2,
        maxPricePerM2: market.maxPricePerM2,
        value: market.value,
        warnings: market.warnings,
      },
    };
  });

export const createComparable = protectedProcedure
  .input(comparableFields.extend({ propertyId: z.number() }))
  .mutation(async ({ input, ctx }) => {
    const { propertyId, ...fields } = input;
    const property = await loadProperty(ctx.user, propertyId, "write");
    const created = await db.comparable.create({
      data: { ...toData(fields, property), propertyId, createdById: ctx.user.id },
    });
    await audit(ctx.user.id, "COMPARABLE_CREATED", created.id, propertyId);
    return created;
  });

export const updateComparable = protectedProcedure
  .input(comparableFields.extend({ comparableId: z.number() }))
  .mutation(async ({ input, ctx }) => {
    const { comparableId, ...fields } = input;
    const existing = await db.comparable.findUnique({ where: { id: comparableId } });
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Comparable no encontrado." });
    }
    const property = await loadProperty(ctx.user, existing.propertyId, "write");
    const data = toData(fields, property);
    const updated = await db.comparable.update({
      where: { id: comparableId },
      data,
    });
    await audit(ctx.user.id, "COMPARABLE_UPDATED", comparableId, property.id, {
      before: existing,
      after: updated,
    });
    return updated;
  });

export const setComparableIncluded = protectedProcedure
  .input(z.object({ comparableId: z.number(), included: z.boolean() }))
  .mutation(async ({ input, ctx }) => {
    const existing = await db.comparable.findUnique({ where: { id: input.comparableId } });
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Comparable no encontrado." });
    }
    await loadProperty(ctx.user, existing.propertyId, "write");
    await db.comparable.update({
      where: { id: input.comparableId },
      data: { included: input.included },
    });
    await audit(
      ctx.user.id,
      input.included ? "COMPARABLE_INCLUDED" : "COMPARABLE_EXCLUDED",
      input.comparableId,
      existing.propertyId,
    );
    return { success: true };
  });

export const deleteComparable = protectedProcedure
  .input(z.object({ comparableId: z.number() }))
  .mutation(async ({ input, ctx }) => {
    const existing = await db.comparable.findUnique({ where: { id: input.comparableId } });
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Comparable no encontrado." });
    }
    await loadProperty(ctx.user, existing.propertyId, "write");
    await db.comparable.delete({ where: { id: input.comparableId } });
    await audit(ctx.user.id, "COMPARABLE_DELETED", input.comparableId, existing.propertyId, {
      before: existing,
    });
    return { success: true };
  });
