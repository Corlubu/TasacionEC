/**
 * Indicadores de la bandeja de revisión (SLA) calculados a partir de la
 * bitácora: cada envío a revisión abre un ciclo que se cierra al aprobar,
 * rechazar o retirar el informe. Así se miden también los ciclos rechazados
 * y reenviados, que el estado actual del informe no conserva.
 */

export type ReviewEvent = {
  reportId: number;
  action: string; // REPORT_PENDING_APPROVAL | REPORT_APPROVED | REPORT_REJECTED | REPORT_DRAFT
  userId: number | null;
  timestamp: Date;
};

export type ReviewCycle = {
  reportId: number;
  submittedAt: Date;
  submittedBy: number | null;
  closedAt: Date | null;
  outcome: "APPROVED" | "REJECTED" | "WITHDRAWN" | null;
  reviewerId: number | null;
};

const HOUR = 3600 * 1000;

export function buildReviewCycles(events: ReviewEvent[]): ReviewCycle[] {
  const sorted = [...events].sort(
    (a, b) => a.timestamp.getTime() - b.timestamp.getTime(),
  );
  const open = new Map<number, ReviewCycle>();
  const cycles: ReviewCycle[] = [];
  for (const e of sorted) {
    if (e.action === "REPORT_PENDING_APPROVAL") {
      const cycle: ReviewCycle = {
        reportId: e.reportId,
        submittedAt: e.timestamp,
        submittedBy: e.userId,
        closedAt: null,
        outcome: null,
        reviewerId: null,
      };
      open.set(e.reportId, cycle);
      cycles.push(cycle);
      continue;
    }
    const cycle = open.get(e.reportId);
    if (!cycle) continue;
    const outcome =
      e.action === "REPORT_APPROVED"
        ? "APPROVED"
        : e.action === "REPORT_REJECTED"
          ? "REJECTED"
          : e.action === "REPORT_DRAFT"
            ? "WITHDRAWN"
            : null;
    if (!outcome) continue;
    cycle.closedAt = e.timestamp;
    cycle.outcome = outcome;
    cycle.reviewerId = outcome === "WITHDRAWN" ? null : e.userId;
    open.delete(e.reportId);
  }
  return cycles;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

export type ReviewMetrics = {
  slaHours: number;
  pending: {
    total: number;
    overdue: number;
    dueSoon: number; // vence en las próximas 25 % del plazo
    oldestHours: number | null;
    items: { reportId: number; submittedAt: Date; ageHours: number; overdue: boolean }[];
  };
  decided: {
    total: number;
    approved: number;
    rejected: number;
    rejectionRate: number | null; // %
    avgHours: number | null;
    medianHours: number | null;
    withinSlaRate: number | null; // %
  };
  byAppraiser: {
    userId: number;
    submitted: number;
    approved: number;
    rejected: number;
    pending: number;
    rejectionRate: number | null;
  }[];
  byReviewer: {
    userId: number;
    decided: number;
    avgHours: number | null;
    withinSlaRate: number | null;
  }[];
};

/**
 * @param since solo se cuentan como "resueltos" los ciclos cerrados desde esta
 *              fecha; la cola pendiente se toma completa.
 */
export function computeReviewMetrics(
  cycles: ReviewCycle[],
  opts: { now: Date; since: Date; slaHours: number },
): ReviewMetrics {
  const { now, since, slaHours } = opts;
  const hours = (a: Date, b: Date) => (b.getTime() - a.getTime()) / HOUR;

  const pendingCycles = cycles.filter((c) => c.closedAt === null);
  const items = pendingCycles
    .map((c) => {
      const ageHours = hours(c.submittedAt, now);
      return {
        reportId: c.reportId,
        submittedAt: c.submittedAt,
        ageHours: round1(ageHours)!,
        overdue: ageHours > slaHours,
      };
    })
    .sort((a, b) => b.ageHours - a.ageHours);

  const decidedCycles = cycles.filter(
    (c) =>
      c.closedAt !== null &&
      c.closedAt >= since &&
      (c.outcome === "APPROVED" || c.outcome === "REJECTED"),
  );
  const durations = decidedCycles.map((c) => hours(c.submittedAt, c.closedAt!));
  const approved = decidedCycles.filter((c) => c.outcome === "APPROVED").length;
  const rejected = decidedCycles.length - approved;
  const pct = (n: number, d: number) => (d ? round1((n / d) * 100) : null);
  const avg = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);

  const appraisers = new Map<number, ReviewMetrics["byAppraiser"][number]>();
  const appraiserRow = (id: number) => {
    let row = appraisers.get(id);
    if (!row) {
      row = { userId: id, submitted: 0, approved: 0, rejected: 0, pending: 0, rejectionRate: null };
      appraisers.set(id, row);
    }
    return row;
  };
  for (const c of cycles) {
    if (c.submittedBy === null) continue;
    const inPeriod = c.submittedAt >= since || c.closedAt === null || c.closedAt >= since;
    if (!inPeriod) continue;
    const row = appraiserRow(c.submittedBy);
    row.submitted++;
    if (c.closedAt === null) row.pending++;
    else if (c.outcome === "APPROVED") row.approved++;
    else if (c.outcome === "REJECTED") row.rejected++;
  }
  for (const row of appraisers.values()) {
    row.rejectionRate = pct(row.rejected, row.approved + row.rejected);
  }

  const reviewers = new Map<number, number[]>();
  for (const c of decidedCycles) {
    if (c.reviewerId === null) continue;
    const list = reviewers.get(c.reviewerId) ?? [];
    list.push(hours(c.submittedAt, c.closedAt!));
    reviewers.set(c.reviewerId, list);
  }

  return {
    slaHours,
    pending: {
      total: items.length,
      overdue: items.filter((i) => i.overdue).length,
      dueSoon: items.filter((i) => !i.overdue && i.ageHours > slaHours * 0.75).length,
      oldestHours: items[0]?.ageHours ?? null,
      items,
    },
    decided: {
      total: decidedCycles.length,
      approved,
      rejected,
      rejectionRate: pct(rejected, decidedCycles.length),
      avgHours: round1(avg(durations)),
      medianHours: round1(median(durations)),
      withinSlaRate: pct(durations.filter((h) => h <= slaHours).length, durations.length),
    },
    byAppraiser: [...appraisers.values()].sort((a, b) => b.submitted - a.submitted),
    byReviewer: [...reviewers.entries()]
      .map(([userId, list]) => ({
        userId,
        decided: list.length,
        avgHours: round1(avg(list)),
        withinSlaRate: pct(list.filter((h) => h <= slaHours).length, list.length),
      }))
      .sort((a, b) => b.decided - a.decided),
  };
}
