import { test } from "node:test";
import assert from "node:assert/strict";
import { LOGIN_LIMITS, isLoginBlocked } from "./loginLimits";

void test("login: bloqueo por correo o por IP", () => {
  assert.equal(isLoginBlocked({ email: 0, ip: 0 }), false);
  assert.equal(isLoginBlocked({ email: LOGIN_LIMITS.maxFailuresPerEmail - 1, ip: 0 }), false);
  assert.equal(isLoginBlocked({ email: LOGIN_LIMITS.maxFailuresPerEmail, ip: 0 }), true);
  assert.equal(isLoginBlocked({ email: 0, ip: LOGIN_LIMITS.maxFailuresPerIp }), true);
});
