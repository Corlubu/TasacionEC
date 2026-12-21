/**
 * Límite de intentos de inicio de sesión, guardado en la base para que valga
 * con varias réplicas. Se bloquea por correo (fuerza bruta a una cuenta) y por
 * IP (relleno de credenciales contra muchas cuentas).
 */
export const LOGIN_LIMITS = {
  windowMinutes: 15,
  maxFailuresPerEmail: 5,
  maxFailuresPerIp: 20,
} as const;

export function isLoginBlocked(failures: { email: number; ip: number }): boolean {
  return (
    failures.email >= LOGIN_LIMITS.maxFailuresPerEmail ||
    failures.ip >= LOGIN_LIMITS.maxFailuresPerIp
  );
}

/** IP del cliente; detrás de un proxy se usa la primera de X-Forwarded-For. */
export function clientIp(req: Request): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim() || null;
  return req.headers.get("x-real-ip");
}
