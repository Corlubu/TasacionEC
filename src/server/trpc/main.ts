import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";
import type { UserRole } from "@prisma/client";
import { db } from "~/server/db";
import {
  getRequestToken,
  verifyToken,
  isSecureRequest,
  sessionCookieHeader,
  clearSessionCookieHeader,
} from "~/server/auth/jwt";
import { clientIp } from "~/server/auth/loginLimits";

export type SessionUser = {
  id: number;
  email: string;
  name: string;
  role: UserRole;
};

export type Context = {
  user: SessionUser | null;
  /** Inicia la sesión del navegador (cookie httpOnly). */
  setSession: (token: string) => void;
  /** Cierra la sesión del navegador. */
  clearSession: () => void;
  /** IP del cliente (para limitar intentos de inicio de sesión). */
  ip: string | null;
};

/**
 * El token viaja en una cookie httpOnly (navegador) o en la cabecera
 * Authorization (clientes de API); nunca en el input, que en las consultas GET
 * terminaría en la URL y en los logs. El rol se lee de la base en cada
 * petición para que un cambio de rol surta efecto de inmediato.
 */
export async function createContext({
  req,
  resHeaders,
}: {
  req: Request;
  resHeaders?: Headers;
}): Promise<Context> {
  const secure = isSecureRequest(req);
  const setSession = (token: string) =>
    resHeaders?.append("Set-Cookie", sessionCookieHeader(token, secure));
  const clearSession = () =>
    resHeaders?.append("Set-Cookie", clearSessionCookieHeader(secure));

  const ip = clientIp(req);
  const token = getRequestToken(req);
  const userId = token ? verifyToken(token) : null;
  if (userId === null) return { user: null, setSession, clearSession, ip };

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, role: true },
  });
  return { user, setSession, clearSession, ip };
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
  return next({ ctx: { ...ctx, user: ctx.user } });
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
