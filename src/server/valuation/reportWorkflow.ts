import type { ReportStatus, UserRole } from "@prisma/client";

export type WorkflowActor = { id: number; role: UserRole };

export type TransitionCheck =
  | { ok: true }
  | { ok: false; code: "FORBIDDEN" | "BAD_REQUEST"; message: string };

const isReviewerRole = (role: UserRole) =>
  role === "ADMIN" || role === "SUPERVISOR";

/**
 * Reglas del flujo de aprobación (segregación de funciones):
 *  - El perito autor envía a revisión (DRAFT/REJECTED → PENDING_APPROVAL),
 *    retira su envío (PENDING_APPROVAL → DRAFT) o reabre uno rechazado
 *    (REJECTED → DRAFT).
 *  - Solo un SUPERVISOR o ADMIN distinto del autor aprueba o rechaza
 *    (PENDING_APPROVAL → APPROVED/REJECTED). El rechazo exige motivo.
 *  - APPROVED es definitivo; GENERATING no admite cambios manuales.
 */
export function checkReportTransition(params: {
  actor: WorkflowActor;
  authorId: number;
  from: ReportStatus;
  to: ReportStatus;
  rejectionReason?: string | null;
}): TransitionCheck {
  const { actor, authorId, from, to, rejectionReason } = params;
  const isAuthor = actor.id === authorId;

  if (from === "APPROVED") {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "El informe ya fue aprobado y no puede modificarse.",
    };
  }
  if (from === "GENERATING" || to === "GENERATING") {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "El informe se está generando; no se puede cambiar su estado.",
    };
  }

  const authorTransitions: Partial<Record<ReportStatus, ReportStatus[]>> = {
    DRAFT: ["PENDING_APPROVAL"],
    REJECTED: ["PENDING_APPROVAL", "DRAFT"],
    PENDING_APPROVAL: ["DRAFT"],
  };
  const reviewerTransitions: Partial<Record<ReportStatus, ReportStatus[]>> = {
    PENDING_APPROVAL: ["APPROVED", "REJECTED"],
  };

  if (reviewerTransitions[from]?.includes(to)) {
    if (!isReviewerRole(actor.role)) {
      return {
        ok: false,
        code: "FORBIDDEN",
        message: "Solo un Supervisor o Administrador puede aprobar o rechazar.",
      };
    }
    if (isAuthor) {
      return {
        ok: false,
        code: "FORBIDDEN",
        message: "No puedes aprobar ni rechazar un informe elaborado por ti.",
      };
    }
    if (to === "REJECTED" && !rejectionReason?.trim()) {
      return {
        ok: false,
        code: "BAD_REQUEST",
        message: "Debes indicar el motivo del rechazo.",
      };
    }
    return { ok: true };
  }

  if (authorTransitions[from]?.includes(to)) {
    if (!isAuthor) {
      return {
        ok: false,
        code: "FORBIDDEN",
        message: "Solo el perito autor puede realizar esta acción.",
      };
    }
    return { ok: true };
  }

  return {
    ok: false,
    code: "BAD_REQUEST",
    message: `Transición no permitida: ${from} → ${to}.`,
  };
}
