/**
 * Oculta valores sensibles (contraseñas, tokens, secretos) antes de escribir
 * objetos en la consola. El loggerLink de tRPC registra el `input` de cada
 * operación y, en desarrollo, la consola se reenvía a la terminal del
 * servidor: sin esto, la contraseña del login quedaba en texto plano.
 */
export const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|signature/i;

export const REDACTED = "[OCULTO]";

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (value instanceof Date || value instanceof Error) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY.test(key) && v != null && v !== "" ? REDACTED : redact(v, depth + 1);
  }
  return out;
}

/** Consola para loggerLink que oculta datos sensibles de los argumentos. */
export const redactingConsole = {
  log: (...args: unknown[]) => console.log(...args.map((a) => redact(a))),
  error: (...args: unknown[]) => console.error(...args.map((a) => redact(a))),
};
