const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]!);
}

/**
 * Devuelve una copia en la que todos los textos (también en objetos y arreglos
 * anidados) están escapados para HTML. Se aplica a los datos antes de armar la
 * plantilla del PDF, así ningún campo ingresado por usuarios o generado por la
 * IA puede inyectar etiquetas.
 */
export function escapeDeep<T>(value: T): T {
  if (typeof value === "string") return escapeHtml(value) as T;
  if (Array.isArray(value)) return value.map(escapeDeep) as T;
  if (value instanceof Date || value === null || typeof value !== "object") {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = escapeDeep(v);
  return out as T;
}

/** Convierte texto ya escapado en párrafos HTML (separados por línea en blanco). */
export function toParagraphs(escapedText: string | null | undefined): string {
  if (!escapedText) return "";
  return escapedText
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}
