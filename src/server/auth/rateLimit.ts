import { db } from "~/server/db";

import { LOGIN_LIMITS } from "./loginLimits";

export { LOGIN_LIMITS, clientIp, isLoginBlocked } from "./loginLimits";

export async function countRecentFailures(email: string, ip: string | null, now = new Date()) {
  const since = new Date(now.getTime() - LOGIN_LIMITS.windowMinutes * 60000);
  // Un inicio de sesión correcto reinicia el contador de esa cuenta.
  const lastSuccess = await db.loginAttempt.findFirst({
    where: { email, success: true, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const emailSince = lastSuccess && lastSuccess.createdAt > since ? lastSuccess.createdAt : since;
  const [byEmail, byIp] = await Promise.all([
    db.loginAttempt.count({
      where: { email, success: false, createdAt: { gt: emailSince } },
    }),
    ip
      ? db.loginAttempt.count({ where: { ip, success: false, createdAt: { gte: since } } })
      : Promise.resolve(0),
  ]);
  return { email: byEmail, ip: byIp };
}

export async function recordLoginAttempt(email: string, ip: string | null, success: boolean) {
  await db.loginAttempt.create({ data: { email, ip, success } });
  // Limpieza ocasional de intentos antiguos.
  if (Math.random() < 0.02) {
    await db.loginAttempt
      .deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 7 * 24 * 3600 * 1000) } } })
      .catch(() => undefined);
  }
}
