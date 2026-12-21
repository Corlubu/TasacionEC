import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, REDACTED } from "./redact";

void test("oculta contraseñas y tokens anidados sin tocar el resto", () => {
  const out = redact({
    input: { email: "a@b.ec", password: "secreta", newPassword: "x", nested: [{ apiKey: "k" }] },
    result: { token: "t", value: 10, when: new Date(0) },
  }) as {
    input: { email: string; password: string; newPassword: string; nested: { apiKey: string }[] };
    result: { token: string; value: number; when: unknown };
  };
  assert.equal(out.input.email, "a@b.ec");
  assert.equal(out.input.password, REDACTED);
  assert.equal(out.input.newPassword, REDACTED);
  assert.equal(out.input.nested[0]?.apiKey, REDACTED);
  assert.equal(out.result.token, REDACTED);
  assert.equal(out.result.value, 10);
  assert.ok(out.result.when instanceof Date);
});

void test("deja pasar valores primitivos y vacíos", () => {
  assert.equal(redact("hola"), "hola");
  assert.equal(redact(null), null);
  assert.deepEqual(redact({ password: "" }), { password: "" });
});
