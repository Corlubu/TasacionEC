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

// ---------------------------------------------------------------------------
// Sesión del navegador: cookie httpOnly
// ---------------------------------------------------------------------------
// El token ya no se guarda en localStorage (cualquier script inyectado podía
// leerlo). Viaja en una cookie que JavaScript no puede leer, con SameSite=Strict
// para que otros sitios no puedan usarla (CSRF). La cabecera Authorization
// sigue aceptándose para clientes de API y pruebas automatizadas.

export const SESSION_COOKIE = "tasacionec_session";
const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60; // igual que TOKEN_TTL

function readCookie(headers: Headers, name: string): string | null {
  const raw = headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** ¿La petición llega por HTTPS (directa o tras un proxy)? */
export function isSecureRequest(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0]!.trim() === "https";
  return new URL(req.url).protocol === "https:";
}

/**
 * Defensa adicional contra CSRF: una petición que modifica datos y se apoya en
 * la cookie debe venir del mismo origen (si el navegador envía Origin).
 */
function isSameOrigin(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Token de la petición: cabecera Bearer o, si no hay, cookie de sesión. */
export function getRequestToken(req: Request): string | null {
  const bearer = getBearerToken(req.headers);
  if (bearer) return bearer;
  const cookie = readCookie(req.headers, SESSION_COOKIE);
  if (cookie && isSameOrigin(req)) return cookie;
  return null;
}

export function sessionCookieHeader(token: string, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

export function clearSessionCookieHeader(secure: boolean): string {
  return [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0",
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}
