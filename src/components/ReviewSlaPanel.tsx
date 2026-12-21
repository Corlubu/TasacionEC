import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Gauge, Hourglass, Timer, TrendingDown } from "lucide-react";
import { useTRPC } from "~/trpc/react";

const fmtHours = (h: number | null | undefined) => {
  if (h === null || h === undefined) return "—";
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} días`;
};
const fmtPct = (p: number | null | undefined) => (p === null || p === undefined ? "—" : `${p}%`);

/** Indicadores de la bandeja: cola frente al SLA y desempeño del periodo. */
export function ReviewSlaPanel() {
  const trpc = useTRPC();
  const [days, setDays] = useState(30);
  const q = useQuery(trpc.getReviewMetrics.queryOptions({ days }));
  const m = q.data;

  if (!m) {
    return <div className="mb-8 h-40 animate-pulse rounded-xl bg-gray-100" />;
  }

  const tiles = [
    {
      label: "Pendientes",
      value: String(m.pending.total),
      sub: m.pending.oldestHours !== null ? `Más antiguo: ${fmtHours(m.pending.oldestHours)}` : "Cola vacía",
      icon: Hourglass,
      tone: "text-blue-700 bg-blue-50",
    },
    {
      label: `Fuera de SLA (${m.slaHours} h)`,
      value: String(m.pending.overdue),
      sub: m.pending.dueSoon ? `${m.pending.dueSoon} por vencer` : "Ninguno por vencer",
      icon: AlertTriangle,
      tone: m.pending.overdue ? "text-red-700 bg-red-50" : "text-green-700 bg-green-50",
    },
    {
      label: "Tiempo de respuesta",
      value: fmtHours(m.decided.medianHours),
      sub: `Mediana · promedio ${fmtHours(m.decided.avgHours)}`,
      icon: Timer,
      tone: "text-purple-700 bg-purple-50",
    },
    {
      label: "Resueltos dentro del SLA",
      value: fmtPct(m.decided.withinSlaRate),
      sub: `${m.decided.total} resueltos en ${m.days} días`,
      icon: Gauge,
      tone: "text-emerald-700 bg-emerald-50",
    },
    {
      label: "Tasa de rechazo",
      value: fmtPct(m.decided.rejectionRate),
      sub: `${m.decided.approved} aprobados · ${m.decided.rejected} rechazados`,
      icon: TrendingDown,
      tone: "text-amber-700 bg-amber-50",
    },
  ];

  return (
    <section className="mb-8 space-y-4" aria-label="Indicadores de revisión">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-gray-900">Indicadores de servicio</h2>
        <select
          aria-label="Periodo"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
        >
          <option value={7}>Últimos 7 días</option>
          <option value={30}>Últimos 30 días</option>
          <option value={90}>Últimos 90 días</option>
          <option value={365}>Último año</option>
        </select>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className={`mb-2 inline-flex rounded-lg p-2 ${t.tone}`}>
              <t.icon className="h-5 w-5" />
            </div>
            <div className="text-2xl font-bold text-gray-900">{t.value}</div>
            <div className="text-sm font-medium text-gray-700">{t.label}</div>
            <div className="mt-1 text-xs text-gray-500">{t.sub}</div>
          </div>
        ))}
      </div>

      {(m.byAppraiser.length > 0 || m.byReviewer.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <h3 className="mb-2 font-semibold text-gray-900">Por perito</h3>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-gray-500">
                  <th className="py-1">Perito</th>
                  <th>Enviados</th>
                  <th>Aprob.</th>
                  <th>Rech.</th>
                  <th>Pend.</th>
                  <th>% rechazo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {m.byAppraiser.map((r) => (
                  <tr key={r.userId}>
                    <td className="py-1.5">{r.name}</td>
                    <td>{r.submitted}</td>
                    <td>{r.approved}</td>
                    <td>{r.rejected}</td>
                    <td>{r.pending}</td>
                    <td className={r.rejectionRate !== null && r.rejectionRate > 30 ? "font-semibold text-red-700" : ""}>
                      {fmtPct(r.rejectionRate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <h3 className="mb-2 font-semibold text-gray-900">Por revisor</h3>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-gray-500">
                  <th className="py-1">Revisor</th>
                  <th>Resueltos</th>
                  <th>Promedio</th>
                  <th>Dentro de SLA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {m.byReviewer.map((r) => (
                  <tr key={r.userId}>
                    <td className="py-1.5">{r.name}</td>
                    <td>{r.decided}</td>
                    <td>{fmtHours(r.avgHours)}</td>
                    <td>{fmtPct(r.withinSlaRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

/** Antigüedad de un envío frente al SLA, para la tarjeta de la bandeja. */
export function slaBadge(submittedAt: Date | string | null | undefined, slaHours: number) {
  if (!submittedAt) return null;
  const hours = (Date.now() - new Date(submittedAt).getTime()) / 3600000;
  const overdue = hours > slaHours;
  const soon = !overdue && hours > slaHours * 0.75;
  return {
    text: `${fmtHours(hours)} en cola${overdue ? " · fuera de SLA" : soon ? " · por vencer" : ""}`,
    cls: overdue ? "bg-red-100 text-red-800" : soon ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-700",
  };
}
