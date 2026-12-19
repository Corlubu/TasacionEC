import { z } from "zod";
import bcryptjs from "bcryptjs";
import { TRPCError } from "@trpc/server";
import {
  LOGIN_LIMITS,
  countRecentFailures,
  isLoginBlocked,
  recordLoginAttempt,
} from "~/server/auth/rateLimit";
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

/** Hash bcrypt válido de una clave aleatoria (no corresponde a ningún usuario). */
const DUMMY_HASH = bcryptjs.hashSync(crypto.randomUUID(), 10);

export const login = baseProcedure
  .input(
    z.object({
      email: z.string().email(),
      password: z.string(),
    })
  )
  .mutation(async ({ input, ctx }) => {
    const email = input.email.trim().toLowerCase();
    if (isLoginBlocked(await countRecentFailures(email, ctx.ip))) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: `Demasiados intentos fallidos. Espera ${LOGIN_LIMITS.windowMinutes} minutos e inténtalo de nuevo.`,
      });
    }

    const user = await db.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
    });

    // Se compara siempre contra un hash para no revelar, por el tiempo de
    // respuesta, si el correo existe.
    const valid = await bcryptjs.compare(input.password, user?.password ?? DUMMY_HASH);

    if (!user || !valid) {
      await recordLoginAttempt(email, ctx.ip, false);
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Invalid email or password",
      });
    }
    await recordLoginAttempt(email, ctx.ip, true);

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
