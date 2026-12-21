import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Archive, History, Loader2, Plus, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { DashboardLayout } from "~/components/DashboardLayout";
import { useAuthStore } from "~/stores/auth-store";
import { useTRPC } from "~/trpc/react";

export const Route = createFileRoute("/admin/parameters")({
  component: ParametersAdminPage,
});

type PropertyType = "HOUSE" | "APARTMENT" | "COMMERCIAL" | "LAND" | "INDUSTRIAL";
type Quality = "ECONOMIC" | "STANDARD" | "GOOD" | "LUXURY";

const TYPE_LABELS: Record<PropertyType, string> = {
  HOUSE: "Casa",
  APARTMENT: "Departamento",
  COMMERCIAL: "Comercial",
  LAND: "Terreno",
  INDUSTRIAL: "Industrial",
};
const QUALITY_LABELS: Record<Quality, string> = {
  ECONOMIC: "Económica",
  STANDARD: "Estándar",
  GOOD: "Buena",
  LUXURY: "Lujo",
};

const usd = (n: number) => `$${n.toLocaleString("es-EC", { maximumFractionDigits: 2 })}`;
const date = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString("es-EC") : "—");
const num = (s: string) => {
  const v = parseFloat(s.replace(",", "."));
  return Number.isFinite(v) ? v : undefined;
};

type RateForm = {
  replacesId?: number;
  propertyType: PropertyType;
  quality: Quality;
  city: string;
  costPerM2: string;
  source: string;
  notes: string;
};
type ZoneForm = {
  replacesId?: number;
  city: string;
  sector: string;
  valuePerM2: string;
  source: string;
  notes: string;
};

function ParametersAdminPage() {
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuthStore();
  const trpc = useTRPC();
  const [history, setHistory] = useState(false);
  const [rateForm, setRateForm] = useState<RateForm | null>(null);
  const [zoneForm, setZoneForm] = useState<ZoneForm | null>(null);

  useEffect(() => {
    if (!isAuthenticated()) {
      void navigate({ to: "/login" });
      return;
    }
    if (user?.role !== "ADMIN") {
      toast.error("Acceso denegado. Solo administradores.");
      void navigate({ to: "/dashboard" });
    }
  }, [isAuthenticated, user, navigate]);

  const tables = useQuery(trpc.listValuationTables.queryOptions({ includeHistory: history }));
  const onError = (e: { message?: string }) => toast.error(e.message || "Error");
  const refresh = (msg: string) => {
    toast.success(msg);
    void tables.refetch();
  };

  const createRate = useMutation(
    trpc.createConstructionRate.mutationOptions({
      onSuccess: () => {
        refresh("Costo de construcción guardado");
        setRateForm(null);
      },
      onError,
    }),
  );
  const retireRate = useMutation(
    trpc.retireConstructionRate.mutationOptions({ onSuccess: () => refresh("Tarifa dada de baja"), onError }),
  );
  const createZone = useMutation(
    trpc.createLandZone.mutationOptions({
      onSuccess: () => {
        refresh("Valor del suelo guardado");
        setZoneForm(null);
      },
      onError,
    }),
  );
  const retireZone = useMutation(
    trpc.retireLandZone.mutationOptions({ onSuccess: () => refresh("Zona dada de baja"), onError }),
  );

  const field = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
  const th = "px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-500";

  return (
    <DashboardLayout>
      <div className="space-y-8 p-6 lg:p-8">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="flex items-center text-3xl font-bold text-gray-900">
              <SlidersHorizontal className="mr-3 h-8 w-8 text-blue-600" />
              Tablas paramétricas
            </h1>
            <p className="mt-2 text-gray-600">
              Costos de construcción y valores del suelo vigentes. Cada cambio crea una nueva
              versión; los informes conservan el valor y la fuente que usaron.
            </p>
          </div>
          <label className="flex items-center space-x-2 text-sm text-gray-700">
            <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />
            <History className="h-4 w-4" />
            <span>Mostrar historial</span>
          </label>
        </div>

        {tables.isLoading && <Loader2 className="h-8 w-8 animate-spin text-blue-600" />}

        {/* Costos de construcción */}
        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b p-4">
            <h2 className="text-lg font-bold text-gray-900">Costo de reposición nuevo (USD/m²)</h2>
            <button
              onClick={() =>
                setRateForm({ propertyType: "HOUSE", quality: "STANDARD", city: "", costPerM2: "", source: "", notes: "" })
              }
              className="flex items-center space-x-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              <span>Nueva tarifa</span>
            </button>
          </div>
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={th}>Tipo</th>
                <th className={th}>Calidad</th>
                <th className={th}>Ciudad</th>
                <th className={th}>USD/m²</th>
                <th className={th}>Fuente</th>
                <th className={th}>Vigencia</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {tables.data?.constructionRates.map((r) => (
                <tr key={r.id} className={r.active ? "" : "text-gray-400"}>
                  <td className="px-4 py-2">{TYPE_LABELS[r.propertyType]}</td>
                  <td className="px-4 py-2">{QUALITY_LABELS[r.quality]}</td>
                  <td className="px-4 py-2">{r.city ?? "Nacional"}</td>
                  <td className="px-4 py-2 font-semibold">{usd(r.costPerM2)}</td>
                  <td className="px-4 py-2">{r.source}</td>
                  <td className="px-4 py-2">
                    {date(r.validFrom)} – {r.validTo ? date(r.validTo) : "vigente"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    {r.active && (
                      <>
                        <button
                          title="Reemplazar (nueva versión)"
                          onClick={() =>
                            setRateForm({
                              replacesId: r.id,
                              propertyType: r.propertyType,
                              quality: r.quality,
                              city: r.city ?? "",
                              costPerM2: String(r.costPerM2),
                              source: "",
                              notes: "",
                            })
                          }
                          className="mr-2 rounded p-1 text-blue-600 hover:bg-blue-50"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </button>
                        <button
                          title="Dar de baja"
                          onClick={() => window.confirm("¿Dar de baja esta tarifa?") && retireRate.mutate({ id: r.id })}
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                        >
                          <Archive className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {tables.data?.constructionRates.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-gray-500">
                    No hay tarifas cargadas. Mientras tanto, los peritos deben ingresar el costo manualmente con su fuente.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        {/* Valor del suelo */}
        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b p-4">
            <h2 className="text-lg font-bold text-gray-900">Valor del suelo por zona (USD/m²)</h2>
            <button
              onClick={() => setZoneForm({ city: "", sector: "", valuePerM2: "", source: "", notes: "" })}
              className="flex items-center space-x-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              <span>Nueva zona</span>
            </button>
          </div>
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={th}>Ciudad</th>
                <th className={th}>Sector / zona</th>
                <th className={th}>USD/m²</th>
                <th className={th}>Fuente</th>
                <th className={th}>Vigencia</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {tables.data?.landZones.map((z) => (
                <tr key={z.id} className={z.active ? "" : "text-gray-400"}>
                  <td className="px-4 py-2">{z.city}</td>
                  <td className="px-4 py-2">{z.sector}</td>
                  <td className="px-4 py-2 font-semibold">{usd(z.valuePerM2)}</td>
                  <td className="px-4 py-2">{z.source}</td>
                  <td className="px-4 py-2">
                    {date(z.validFrom)} – {z.validTo ? date(z.validTo) : "vigente"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    {z.active && (
                      <>
                        <button
                          title="Reemplazar (nueva versión)"
                          onClick={() =>
                            setZoneForm({
                              replacesId: z.id,
                              city: z.city,
                              sector: z.sector,
                              valuePerM2: String(z.valuePerM2),
                              source: "",
                              notes: "",
                            })
                          }
                          className="mr-2 rounded p-1 text-blue-600 hover:bg-blue-50"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </button>
                        <button
                          title="Dar de baja"
                          onClick={() => window.confirm("¿Dar de baja esta zona?") && retireZone.mutate({ id: z.id })}
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                        >
                          <Archive className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {tables.data?.landZones.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-gray-500">
                    No hay zonas cargadas. Mientras tanto, los peritos deben ingresar el valor del suelo manualmente con su fuente.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>

      {rateForm && (
        <Modal
          title={rateForm.replacesId ? "Reemplazar tarifa (nueva versión)" : "Nueva tarifa de construcción"}
          onClose={() => setRateForm(null)}
          pending={createRate.isPending}
          onSubmit={() => {
            const costPerM2 = num(rateForm.costPerM2);
            if (!costPerM2) return toast.error("Ingresa el costo por m²");
            createRate.mutate({
              propertyType: rateForm.propertyType,
              quality: rateForm.quality,
              city: rateForm.city || undefined,
              costPerM2,
              source: rateForm.source,
              notes: rateForm.notes || undefined,
              replacesId: rateForm.replacesId,
            });
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className="text-xs text-gray-600">Tipo de inmueble</span>
              <select
                className={field}
                disabled={!!rateForm.replacesId}
                value={rateForm.propertyType}
                onChange={(e) => setRateForm({ ...rateForm, propertyType: e.target.value as PropertyType })}
              >
                {(Object.keys(TYPE_LABELS) as PropertyType[]).map((t) => (
                  <option key={t} value={t}>{TYPE_LABELS[t]}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="text-xs text-gray-600">Calidad</span>
              <select
                className={field}
                disabled={!!rateForm.replacesId}
                value={rateForm.quality}
                onChange={(e) => setRateForm({ ...rateForm, quality: e.target.value as Quality })}
              >
                {(Object.keys(QUALITY_LABELS) as Quality[]).map((q) => (
                  <option key={q} value={q}>{QUALITY_LABELS[q]}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="text-xs text-gray-600">Ciudad (vacío = nacional)</span>
              <input className={field} disabled={!!rateForm.replacesId} value={rateForm.city} onChange={(e) => setRateForm({ ...rateForm, city: e.target.value })} />
            </label>
            <label>
              <span className="text-xs text-gray-600">Costo USD/m²</span>
              <input className={field} inputMode="decimal" value={rateForm.costPerM2} onChange={(e) => setRateForm({ ...rateForm, costPerM2: e.target.value })} />
            </label>
            <label className="col-span-2">
              <span className="text-xs text-gray-600">Fuente *</span>
              <input className={field} placeholder="Ej. Cámara de la Construcción, presupuesto referencial, oct-2026" value={rateForm.source} onChange={(e) => setRateForm({ ...rateForm, source: e.target.value })} />
            </label>
            <label className="col-span-2">
              <span className="text-xs text-gray-600">Notas</span>
              <textarea className={field} rows={2} value={rateForm.notes} onChange={(e) => setRateForm({ ...rateForm, notes: e.target.value })} />
            </label>
          </div>
        </Modal>
      )}

      {zoneForm && (
        <Modal
          title={zoneForm.replacesId ? "Reemplazar valor del suelo (nueva versión)" : "Nueva zona de valor del suelo"}
          onClose={() => setZoneForm(null)}
          pending={createZone.isPending}
          onSubmit={() => {
            const valuePerM2 = num(zoneForm.valuePerM2);
            if (!valuePerM2) return toast.error("Ingresa el valor por m²");
            createZone.mutate({
              city: zoneForm.city,
              sector: zoneForm.sector,
              valuePerM2,
              source: zoneForm.source,
              notes: zoneForm.notes || undefined,
              replacesId: zoneForm.replacesId,
            });
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className="text-xs text-gray-600">Ciudad *</span>
              <input className={field} disabled={!!zoneForm.replacesId} value={zoneForm.city} onChange={(e) => setZoneForm({ ...zoneForm, city: e.target.value })} />
            </label>
            <label>
              <span className="text-xs text-gray-600">Sector / zona *</span>
              <input className={field} disabled={!!zoneForm.replacesId} value={zoneForm.sector} onChange={(e) => setZoneForm({ ...zoneForm, sector: e.target.value })} />
            </label>
            <label>
              <span className="text-xs text-gray-600">Valor USD/m²</span>
              <input className={field} inputMode="decimal" value={zoneForm.valuePerM2} onChange={(e) => setZoneForm({ ...zoneForm, valuePerM2: e.target.value })} />
            </label>
            <label className="col-span-2">
              <span className="text-xs text-gray-600">Fuente *</span>
              <input className={field} placeholder="Ej. AIVA municipal 2026, estudio de mercado propio" value={zoneForm.source} onChange={(e) => setZoneForm({ ...zoneForm, source: e.target.value })} />
            </label>
            <label className="col-span-2">
              <span className="text-xs text-gray-600">Notas</span>
              <textarea className={field} rows={2} value={zoneForm.notes} onChange={(e) => setZoneForm({ ...zoneForm, notes: e.target.value })} />
            </label>
          </div>
        </Modal>
      )}
    </DashboardLayout>
  );
}

function Modal({
  title,
  children,
  onClose,
  onSubmit,
  pending,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  onSubmit: () => void;
  pending: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-xl space-y-4 rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-gray-900">{title}</h3>
          <button onClick={onClose}>
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>
        {children}
        <div className="flex justify-end space-x-3">
          <button onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold">
            Cancelar
          </button>
          <button
            onClick={onSubmit}
            disabled={pending}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </div>
    </div>
  );
}
