import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateVerificationCode,
  normalizeVerificationCode,
  checkSignedPdf,
  sha256Hex,
  verifyUrl,
} from "./seal";
import { splitConditions, fillPlaceholders, snapshotFromTemplate } from "./templates";

void test("código de verificación: formato y normalización", () => {
  const codes = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const c = generateVerificationCode();
    assert.match(c, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    codes.add(c);
  }
  assert.equal(codes.size, 200);
  assert.equal(normalizeVerificationCode(" abcd efgh-jkmn "), "ABCD-EFGH-JKMN");
  assert.equal(normalizeVerificationCode("ABCD-EFGH-JKM"), null);
  assert.equal(normalizeVerificationCode("ABCD-EFGH-JKM0"), null); // 0 no existe
});

void test("verifyUrl quita barras finales", () => {
  assert.equal(verifyUrl("https://x.ec/", "AAAA-BBBB-CCCC"), "https://x.ec/verify/AAAA-BBBB-CCCC");
});

const original = Buffer.from("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\n", "latin1");
const sigUpdate = Buffer.from(
  "2 0 obj<</Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [0 10 20 30] /Contents <00>>>endobj\n%%EOF\n",
  "latin1",
);

void test("PDF firmado por actualización incremental es válido", () => {
  assert.deepEqual(checkSignedPdf(original, Buffer.concat([original, sigUpdate])), { ok: true });
});

void test("PDF firmado pero modificado se rechaza", () => {
  const tampered = Buffer.from(original);
  tampered[10] = 0x58;
  const r = checkSignedPdf(original, Buffer.concat([tampered, sigUpdate]));
  assert.equal(r.ok, false);
});

void test("PDF sin firma o idéntico se rechaza", () => {
  assert.equal(checkSignedPdf(original, original).ok, false);
  const noSig = Buffer.concat([original, Buffer.from("3 0 obj<<>>endobj\n", "latin1")]);
  assert.equal(checkSignedPdf(original, noSig).ok, false);
  assert.equal(checkSignedPdf(original, Buffer.from("hola mundo, no es pdf")).ok, false);
});

void test("sha256Hex", () => {
  assert.equal(sha256Hex(Buffer.from("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

void test("plantillas: condiciones por línea y marcadores", () => {
  assert.deepEqual(splitConditions("- Uno\n\n2) Dos\n• Tres  "), ["Uno", "Dos", "Tres"]);
  assert.equal(
    fillPlaceholders("Para {proposito} de {institucion}.", { proposito: "crédito", institucion: null }),
    "Para crédito de la entidad solicitante.",
  );
  const def = snapshotFromTemplate(null);
  assert.equal(def.templateId, null);
  assert.ok(def.limitingConditions.length >= 5);
});
