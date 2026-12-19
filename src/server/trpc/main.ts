import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";
import type { UserRole } from "@prisma/client";
import { db } from "~/server/db";
import { getBearerToken, verifyToken } from "~/server/auth/jwt";

export type SessionUser = {
  id: number;
  email: string;
  name: string;
  role: UserRole;
};

export type Context = {
  user: SessionUser | null;
};

/**
 * El token viaja en la cabecera Authorization (nunca en el input, que en las
 * consultas GET terminaría en la URL y en los logs). El rol se lee de la base
 * en cada petición para que un cambio de rol surta efecto de inmediato.
 */
export async function createContext({
  req,
}: {
  req: Request;
}): Promise<Context> {
  const token = getBearerToken(req.headers);
  if (!token) return { user: null };

  const userId = verifyToken(token);
  if (userId === null) return { user: null };

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, role: true },
  });
  return { user };
}

const t = initTRPC.context<Context>().create({
  transformer: superjson,
  sse: {
    enabled: true,
    client: {
      reconnectAfterInactivityMs: 5000,
    },
    ping: {
      enabled: true,
      intervalMs: 2500,
    },
  },
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

export const createCallerFactory = t.createCallerFactory;
export const createTRPCRouter = t.router;

/** Procedimiento público (solo login y registro). */
export const baseProcedure = t.procedure;

/** Requiere un usuario autenticado; `ctx.user` queda garantizado. */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Sesión inválida o expirada. Inicia sesión nuevamente.",
    });
  }
  return next({ ctx: { user: ctx.user } });
});

/** Requiere uno de los roles indicados. */
export const roleProcedure = (...roles: UserRole[]) =>
  protectedProcedure.use(({ ctx, next }) => {
    if (!roles.includes(ctx.user.role)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "No tienes permisos para realizar esta acción.",
      });
    }
    return next();
  });

export const isReviewer = (user: SessionUser) =>
  user.role === "ADMIN" || user.role === "SUPERVISOR";
