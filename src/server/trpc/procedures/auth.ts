import { z } from "zod";
import bcryptjs from "bcryptjs";
import { TRPCError } from "@trpc/server";
import { baseProcedure, protectedProcedure } from "../main";
import { signToken } from "~/server/auth/jwt";
import { db } from "~/server/db";

export const signup = baseProcedure
  .input(
    z.object({
      email: z.string().email(),
      password: z.string().min(8),
      name: z.string().min(1),
    })
  )
  .mutation(async ({ input, ctx }) => {
    // Check if user already exists
    const existing = await db.user.findUnique({
      where: { email: input.email },
    });

    if (existing) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "User with this email already exists",
      });
    }

    // Hash password
    const hashedPassword = await bcryptjs.hash(input.password, 10);

    // Create user
    const user = await db.user.create({
      data: {
        email: input.email,
        password: hashedPassword,
        name: input.name,
        role: "APPRAISER",
      },
    });

    // La sesión viaja en una cookie httpOnly; el token no se devuelve al
    // JavaScript de la página.
    ctx.setSession(signToken(user.id));

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  });

export const login = baseProcedure
  .input(
    z.object({
      email: z.string().email(),
      password: z.string(),
    })
  )
  .mutation(async ({ input, ctx }) => {
    // Find user
    const user = await db.user.findUnique({
      where: { email: input.email },
    });

    if (!user) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Invalid email or password",
      });
    }

    // Verify password
    const valid = await bcryptjs.compare(input.password, user.password);

    if (!valid) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Invalid email or password",
      });
    }

    // La sesión viaja en una cookie httpOnly; el token no se devuelve al
    // JavaScript de la página.
    ctx.setSession(signToken(user.id));

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  });

export const getCurrentUser = protectedProcedure.query(({ ctx }) => ctx.user);

/** Datos profesionales que se imprimen en el bloque de firma del informe. */
export const getMyProfile = protectedProcedure.query(({ ctx }) =>
  db.user.findUniqueOrThrow({
    where: { id: ctx.user.id },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      professionalTitle: true,
      professionalRegistry: true,
      identification: true,
    },
  }),
);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable();

export const updateMyProfile = protectedProcedure
  .input(
    z.object({
      name: z.string().trim().min(1).max(120),
      professionalTitle: optionalText(40),
      professionalRegistry: optionalText(60),
      identification: optionalText(20),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const user = await db.user.update({
      where: { id: ctx.user.id },
      data: input,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        professionalTitle: true,
        professionalRegistry: true,
        identification: true,
      },
    });
    await db.auditLog.create({
      data: {
        userId: ctx.user.id,
        action: "PROFILE_UPDATED",
        entity: "User",
        entityId: ctx.user.id,
        changes: JSON.stringify(input),
      },
    });
    return user;
  });

export const logout = baseProcedure.mutation(({ ctx }) => {
  ctx.clearSession();
  return { success: true };
});
