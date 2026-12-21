import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, isReviewer } from "../main";
import { db } from "~/server/db";
import {
  signedUploadUrl,
  storageRef,
  withSignedPhotoUrls,
  deleteObject,
} from "~/server/storage";

// Solo imágenes y PDF (documentos escaneados).
const ALLOWED_TYPES = /^(image\/(jpeg|jpg|png|webp|heic|heif)|application\/pdf)$/;
const fileTypeSchema = z
  .string()
  .regex(ALLOWED_TYPES, "Tipo de archivo no permitido");

// Evita rutas como "../otra-propiedad/x.jpg" o caracteres raros en la clave.
function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "archivo";
  return base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "archivo";
}

export const generateUploadUrl = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
      fileName: z.string(),
      fileType: fileTypeSchema,
      category: z.enum([
        "facade",
        "interior",
        "kitchen",
        "bathroom",
        "damage",
        "document",
      ]),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    // Verify property ownership
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
    });

    if (!property || property.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Property not found or access denied",
      });
    }

    // Generate unique object key
    const timestamp = Date.now();
    const objectKey = `property-${input.propertyId}/${timestamp}-${safeFileName(input.fileName)}`;

    const uploadUrl = await signedUploadUrl(objectKey, input.fileType);

    return {
      uploadUrl,
      objectKey,
    };
  });

export const confirmPhotoUpload = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
      objectKey: z.string(),
      category: z.string(),
      caption: z.string().optional(),
      latitude: z.number().optional(),
      longitude: z.number().optional(),
      timestamp: z.string().optional(),
      deviceInfo: z.string().optional(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    // Verify property ownership
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
    });

    if (!property || property.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Property not found or access denied",
      });
    }

    // La clave debe pertenecer a esta propiedad (la emitió generateUploadUrl).
    if (
      !input.objectKey.startsWith(`property-${input.propertyId}/`) ||
      input.objectKey.includes("..")
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Clave de archivo inválida",
      });
    }

    // No se guarda una URL pública: el acceso se firma al leer.
    const url = storageRef(input.objectKey);

    // Save photo metadata (Mantenemos el nombre 'minioKey' por compatibilidad con la BD, aunque ahora sea S3)
    const photo = await db.propertyPhoto.create({
      data: {
        propertyId: input.propertyId,
        minioKey: input.objectKey,
        url,
        category: input.category,
        caption: input.caption,
        latitude: input.latitude,
        longitude: input.longitude,
        timestamp: input.timestamp ? new Date(input.timestamp) : null,
        deviceInfo: input.deviceInfo,
      },
    });

    // Create audit log
    await db.auditLog.create({
      data: {
        userId,
        action: "PHOTO_UPLOADED",
        entity: "PropertyPhoto",
        entityId: photo.id,
        propertyId: input.propertyId,
        metadata: JSON.stringify({ category: input.category }),
      },
    });

    return photo;
  });

export const getPropertyPhotos = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
    }),
  )
  .query(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    // Verify property ownership
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
    });

    if (!property || (property.userId !== userId && !isReviewer(ctx.user))) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Property not found or access denied",
      });
    }

    const photos = await db.propertyPhoto.findMany({
      where: { propertyId: input.propertyId },
      orderBy: { createdAt: "desc" },
    });

    return withSignedPhotoUrls(photos);
  });

export const generateBatchUploadUrls = protectedProcedure
  .input(
    z.object({
      propertyId: z.number(),
      files: z
        .array(
          z.object({
            fileName: z.string(),
            fileType: fileTypeSchema,
            category: z.enum([
              "facade",
              "interior",
              "kitchen",
              "bathroom",
              "damage",
              "document",
            ]),
          }),
        )
        .min(1)
        .max(20),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    // Verify property ownership
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
      include: {
        photos: true,
      },
    });

    if (!property || property.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Property not found or access denied",
      });
    }

    // Check photo count limits (5-20 total)
    const currentPhotoCount = property.photos.length;
    const newPhotoCount = currentPhotoCount + input.files.length;

    if (newPhotoCount > 20) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Cannot upload ${input.files.length} photos. Maximum is 20 photos per property. Current count: ${currentPhotoCount}`,
      });
    }

    // Generar URLs prefirmadas para todos los archivos usando AWS SDK
    const uploadUrls = await Promise.all(
      input.files.map(async (file) => {
        const timestamp = Date.now();
        const randomId = Math.random().toString(36).substring(7);
        const objectKey = `property-${input.propertyId}/${timestamp}-${randomId}-${safeFileName(file.fileName)}`;

        const uploadUrl = await signedUploadUrl(objectKey, file.fileType);

        return {
          fileName: file.fileName,
          category: file.category,
          uploadUrl,
          objectKey,
        };
      }),
    );

    return {
      uploadUrls,
      currentPhotoCount,
      newTotalCount: newPhotoCount,
    };
  });

export const deletePropertyPhoto = protectedProcedure
  .input(
    z.object({
      photoId: z.number(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    // Get photo with property info
    const photo = await db.propertyPhoto.findUnique({
      where: { id: input.photoId },
      include: {
        property: true,
      },
    });

    if (!photo) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Photo not found",
      });
    }

    // Verify ownership
    if (photo.property.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Access denied",
      });
    }

    // Only allow deleting photos if property is in DRAFT status
    if (photo.property.status !== "DRAFT") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Photos can only be deleted when property is in DRAFT status",
      });
    }

    // Delete from database
    await db.propertyPhoto.delete({
      where: { id: input.photoId },
    });

    try {
      await deleteObject(photo.minioKey);
    } catch (error) {
      // El registro ya se eliminó; un objeto huérfano no expone datos porque
      // el bucket es privado.
      console.error("Error eliminando el objeto del almacenamiento:", error);
    }

    // Create audit log
    await db.auditLog.create({
      data: {
        userId,
        action: "PHOTO_DELETED",
        entity: "PropertyPhoto",
        entityId: photo.id,
        propertyId: photo.propertyId,
        metadata: JSON.stringify({ category: photo.category }),
      },
    });

    return { success: true };
  });
