import crypto from "crypto";

/**
 * Sello de aprobación y verificación de documentos.
 *
 * Al aprobar un informe se genera el PDF definitivo con un código de
 * verificación; se guarda su SHA-256. Cualquier tercero (banco, juzgado) puede
 * consultar el código en la página pública de verificación y comprobar que el
 * archivo que recibió es idéntico al emitido.
 */

// Sin caracteres ambiguos (0/O, 1/I/L).
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** Código de 12 caracteres (≈59 bits), en grupos: ABCD-EFGH-JKMN. */
export function generateVerificationCode(): string {
  const bytes = crypto.randomBytes(12);
  let out = "";
  for (let i = 0; i < 12; i++) {
    out += ALPHABET[bytes[i]! % ALPHABET.length];
    if (i === 3 || i === 7) out += "-";
  }
  return out;
}

/** Normaliza lo que escribe un usuario: mayúsculas, sin espacios, con guiones. */
export function normalizeVerificationCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.length !== 12) return null;
  for (const ch of raw) if (!ALPHABET.includes(ch)) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

export function sha256Hex(data: Buffer | Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function verifyUrl(baseUrl: string | undefined, code: string): string {
  const base = (baseUrl || "http://localhost:3000").replace(/\/+$/, "");
  return `${base}/verify/${code}`;
}

export type SignedPdfCheck =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Comprueba que `signed` sea el PDF sellado `original` con una firma
 * electrónica añadida. Las herramientas de firma PAdES (FirmaEC, Adobe,
 * jSignPdf) agregan la firma como actualización incremental: el archivo
 * firmado empieza exactamente con los bytes del original. Así se garantiza que
 * no se alteró ningún contenido antes de firmar.
 */
export function checkSignedPdf(original: Buffer, signed: Buffer): SignedPdfCheck {
  if (signed.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return { ok: false, reason: "El archivo no es un PDF." };
  }
  if (signed.length <= original.length) {
    return {
      ok: false,
      reason: "El archivo no contiene una firma añadida al documento sellado.",
    };
  }
  if (!signed.subarray(0, original.length).equals(original)) {
    return {
      ok: false,
      reason:
        "El PDF no corresponde al documento sellado (su contenido fue modificado o se firmó otro archivo). Descarga el PDF sellado y fírmalo sin editarlo.",
    };
  }
  const appended = signed.subarray(original.length).toString("latin1");
  const hasSignature =
    /\/ByteRange\s*\[/.test(appended) &&
    /\/Type\s*\/Sig\b|\/FT\s*\/Sig\b|\/SubFilter\s*\/(adbe|ETSI)/.test(appended);
  if (!hasSignature) {
    return {
      ok: false,
      reason: "No se encontró una firma electrónica en el PDF.",
    };
  }
  return { ok: true };
}
