import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "~/server/env";

// Duración de la sesión. Antes era 30 días; se reduce para limitar el impacto
// de un token robado.
export const TOKEN_TTL = "12h";

export function signToken(userId: number): string {
  return jwt.sign({ userId }, env.JWT_SECRET, { expiresIn: TOKEN_TTL });
}

/** Devuelve el userId del token o null si es inválido o expiró. */
export function verifyToken(token: string): number | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    const parsed = z.object({ userId: z.number() }).safeParse(payload);
    return parsed.success ? parsed.data.userId : null;
  } catch {
    return null;
  }
}

/** Extrae el token de la cabecera `Authorization: Bearer <token>`. */
export function getBearerToken(headers: Headers): string | null {
  const header = headers.get("authorization");
  if (!header) return null;
  const [scheme, value] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !value) return null;
  return value.trim();
}
