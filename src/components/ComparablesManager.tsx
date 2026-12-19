import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  BarChart3,
  EyeOff,
  Eye,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useTRPC } from "~/trpc/react";

const usd = (n: number | null | undefined, decimals = 0) =>
  n === null || n === undefined
    ? "—"
    : `$${n.toLocaleString("es-EC", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}`;

const FACTORS = [
  {
    key: "negotiationFactor",
    label: "Negociación",
    help: "Ofertas: descuento esperado al cierre (p. ej. 0,95). Ventas cerradas: 1.",
  },
  { key: "locationAdjustment", label: "Ubicación", help: "Mejor ubicación que el sujeto → < 1." },
  { key: "sizeAdjustment", label: "Superficie", help: "Lotes/inmuebles más pequeños suelen tener mayor $/m² → < 1." },
  { key: "ageAdjustment", label: "Edad", help: "Comparable más nuevo que el sujeto → < 1." },
  { key: "qualityAdjustment", label: "Calidad / estado", help: "Mejores acabados o estado → < 1." },
  { key: "otherAdjustment", label: "Otros", help: "Frente, forma, topografía, piso… (explica en notas)." },
] as const;

type FactorKey = (typeof FACTORS)[number]["key"];

type FormState = {
  address: string;
  source: string;
  sourceType: "OFFER" | "SALE" | "APPRAISAL";
  sourceUrl: string;
  contactInfo: string;
  latitude: string;
  longitude: string;
  distance: string;
  price: string;
  area: string;
  landArea: string;
  bedrooms: string;
  bathrooms: string;
  yearBuilt: string;
  conservationState: string;
  listingDate: string;
  adjustmentNotes: string;
  included: boolean;
} & Record<FactorKey, string>;

const emptyForm: FormState = {
  address: "",
  source: "",
  sourceType: "OFFER",
  sourceUrl: "",
  contactInfo: "",
  latitude: "",
  longitude: "",
  distance: "",
  price: "",
  area: "",
  landArea: "",
  bedrooms: "",
  bathrooms: "",
  yearBuilt: "",
  conservationState: "",
  listingDate: "",
  adjustmentNotes: "",
  included: true,
  negotiationFactor: "0.95",
  locationAdjustment: "1",
  sizeAdjustment: "1",
  ageAdjustment: "1",
  qualityAdjustment: "1",
  otherAdjustment: "1",
};

const num = (s: string) => {
  const v = parseFloat(s.replace(",", "."));
  return Number.isFinite(v) ? v : undefined;
};
const int = (s: string) => {
  const v = parseInt(s, 10);
  return Number.isFinite(v) ? v : undefined;
};
const str = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));

const SOURCE_TYPE_LABELS = { OFFER: "Oferta", SALE: "Venta cerrada", APPRAISAL: "Avalúo" };

export function ComparablesManager({ propertyId }: { propertyId: number }) {
  const trpc = useTRPC();
  const query = useQuery(trpc.getComparables.queryOptions({ propertyId }));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);

  const onDone = (msg: string) => {
    toast.success(msg);
    void query.refetch();
  };
  const onError = (e: { message?: string }) =>
    toast.error(e.message || "No se pudo guardar el comparable");

  const createMutation = useMutation(
    trpc.createComparable.mutationOptions({
      onSuccess: () => {
        onDone("Comparable agregado");
        setShowForm(false);
      },
      onError,
    }),
  );
  const updateMutation = useMutation(
    trpc.updateComparable.mutationOptions({
      onSuccess: () => {
        onDone("Comparable actualizado");
        setShowForm(false);
      },
      onError,
    }),
  );
  const includeMutation = useMutation(
    trpc.setComparableIncluded.mutationOptions({
      onSuccess: () => void query.refetch(),
      onError,
    }),
  );
  const deleteMutation = useMutation(
    trpc.deleteComparable.mutationOptions({
      onSuccess: () => onDone("Comparable eliminado"),
      onError,
    }),
  );

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }
  if (query.isError || !query.data) {
    return <p className="text-red-600">{query.error?.message ?? "Error al cargar comparables"}</p>;
  }

  const { comparables, market, subject, canEdit } = query.data;

  const openNew = () => {
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
  };

  const openEdit = (c: (typeof comparables)[number]) => {
    setEditingId(c.id);
    setForm({
      address: c.address,
      source: c.source,
      sourceType: c.sourceType,
      sourceUrl: str(c.sourceUrl),
      contactInfo: str(c.contactInfo),
      latitude: str(c.latitude),
      longitude: str(c.longitude),
      distance: str(c.distance),
      price: str(c.price),
      area: str(c.area),
      landArea: str(c.landArea),
      bedrooms: str(c.bedrooms),
      bathrooms: str(c.bathrooms),
      yearBuilt: str(c.yearBuilt),
      conservationState: str(c.conservationState),
      listingDate: c.listingDate ? new Date(c.listingDate).toISOString().slice(0, 10) : "",
      adjustmentNotes: str(c.adjustmentNotes),
      included: c.included,
      negotiationFactor: str(c.negotiationFactor),
      locationAdjustment: str(c.locationAdjustment),
      sizeAdjustment: str(c.sizeAdjustment),
      ageAdjustment: str(c.ageAdjustment),
      qualityAdjustment: str(c.qualityAdjustment),
      otherAdjustment: str(c.otherAdjustment),
    });
    setShowForm(true);
  };

  const price = num(form.price);
  const area = num(form.area);
  const totalFactor = FACTORS.reduce((acc, f) => acc * (num(form[f.key]) ?? 1), 1);
  const ppm2 = price && area ? price / area : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!price || !area) {
      toast.error("Precio y área son obligatorios");
      return;
    }
    const lat = num(form.latitude);
    const lng = num(form.longitude);
    const payload = {
      address: form.address,
      source: form.source,
      sourceType: form.sourceType,
      sourceUrl: form.sourceUrl || undefined,
      contactInfo: form.contactInfo || undefined,
      latitude: lat !== undefined && lng !== undefined ? lat : undefined,
      longitude: lat !== undefined && lng !== undefined ? lng : undefined,
      distance: num(form.distance),
      price,
      area,
      landArea: num(form.landArea),
      bedrooms: int(form.bedrooms),
      bathrooms: int(form.bathrooms),
      yearBuilt: int(form.yearBuilt),
      conservationState: (form.conservationState || undefined) as
        | "EXCELLENT"
        | "GOOD"
        | "REGULAR"
        | "POOR"
        | "VERY_POOR"
        | undefined,
      listingDate: form.listingDate ? new Date(form.listingDate) : undefined,
      adjustmentNotes: form.adjustmentNotes || undefined,
      included: form.included,
      negotiationFactor: num(form.negotiationFactor) ?? 1,
      locationAdjustment: num(form.locationAdjustment) ?? 1,
      sizeAdjustment: num(form.sizeAdjustment) ?? 1,
      ageAdjustment: num(form.ageAdjustment) ?? 1,
      qualityAdjustment: num(form.qualityAdjustment) ?? 1,
      otherAdjustment: num(form.otherAdjustment) ?? 1,
    };
    if (editingId) updateMutation.mutate({ ...payload, comparableId: editingId });
    else createMutation.mutate({ ...payload, propertyId });
  };

  const cv = market.coefficientOfVariation;
  const cvColor =
    cv === null ? "text-gray-500" : cv > 0.15 ? "text-red-600" : cv > 0.1 ? "text-amber-600" : "text-green-600";

  const input =
    "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-blue-500";
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-6">
      {/* Resumen del enfoque de mercado */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center text-lg font-bold text-gray-900">
            <BarChart3 className="mr-2 h-5 w-5 text-blue-600" />
            Enfoque de mercado (homologación)
          </h3>
          {canEdit && (
            <button
              onClick={openNew}
              className="flex items-center space-x-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              <span>Agregar comparable</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Stat label="Comparables incluidos" value={String(market.count)} />
          <Stat label="Media homologada /m²" value={usd(market.meanPricePerM2)} />
          <Stat label="Mediana /m²" value={usd(market.medianPricePerM2)} />
          <Stat
            label="Coef. de variación"
            value={cv === null ? "—" : `${(cv * 100).toFixed(1)} %`}
            className={cvColor}
          />
          <Stat
            label={`Valor indicado (${subject.referenceArea ?? "?"} m² de ${subject.referenceAreaLabel})`}
            value={usd(market.value)}
            className="text-blue-700"
          />
        </div>
        {market.warnings.length > 0 && (
          <ul className="mt-4 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            {market.warnings.map((w) => (
              <li key={w} className="flex items-start">
                <AlertTriangle className="mr-2 mt-0.5 h-4 w-4 flex-shrink-0" />
                {w}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-gray-500">
          Valor indicado = media del $/m² homologado × {subject.referenceAreaLabel} del inmueble.
          Factores &gt; 1 cuando el comparable es inferior al inmueble valorado, &lt; 1 cuando es superior.
        </p>
      </div>

      {/* Tabla */}
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
        {comparables.length === 0 ? (
          <p className="p-8 text-center text-gray-500">
            Aún no hay comparables. Registra al menos 3 ofertas o ventas similares y cercanas.
          </p>
        ) : (
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 text-left">Comparable</th>
                <th className="px-4 py-3 text-right">Precio</th>
                <th className="px-4 py-3 text-right">Área</th>
                <th className="px-4 py-3 text-right">$/m²</th>
                <th className="px-4 py-3 text-right">Factor total</th>
                <th className="px-4 py-3 text-right">$/m² homologado</th>
                <th className="px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {comparables.map((c) => (
                <tr key={c.id} className={c.included ? "" : "bg-gray-50 text-gray-400"}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-900">{c.address}</div>
                    <div className="text-xs text-gray-500">
                      {SOURCE_TYPE_LABELS[c.sourceType]} · {c.source} · {Math.round(c.distance)} m
                      {!c.included && " · EXCLUIDO"}
                    </div>
                    {c.warnings.map((w) => (
                      <div key={w} className="mt-1 text-xs text-amber-700">
                        ⚠ {w}
                      </div>
                    ))}
                  </td>
                  <td className="px-4 py-3 text-right">{usd(c.price)}</td>
                  <td className="px-4 py-3 text-right">{c.area} m²</td>
                  <td className="px-4 py-3 text-right">{usd(c.pricePerM2)}</td>
                  <td className="px-4 py-3 text-right">{c.totalFactor.toFixed(3)}</td>
                  <td className="px-4 py-3 text-right font-semibold">{usd(c.homologatedPricePerM2)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    {canEdit ? (
                      <div className="flex justify-end space-x-2">
                        <button
                          title={c.included ? "Excluir del cálculo" : "Incluir en el cálculo"}
                          onClick={() =>
                            includeMutation.mutate({ comparableId: c.id, included: !c.included })
                          }
                          className="rounded p-1 text-gray-500 hover:bg-gray-100"
                        >
                          {c.included ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                        <button
                          title="Editar"
                          onClick={() => openEdit(c)}
                          className="rounded p-1 text-blue-600 hover:bg-blue-50"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          title="Eliminar"
                          onClick={() => {
                            if (window.confirm("¿Eliminar este comparable?")) {
                              deleteMutation.mutate({ comparableId: c.id });
                            }
                          }}
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-gray-400">Solo lectura</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Formulario */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4">
          <form
            onSubmit={submit}
            className="my-8 w-full max-w-3xl space-y-5 rounded-xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-bold text-gray-900">
                {editingId ? "Editar comparable" : "Nuevo comparable"}
              </h3>
              <button type="button" onClick={() => setShowForm(false)}>
                <X className="h-5 w-5 text-gray-500" />
              </button>
            </div>

            <fieldset className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <legend className="mb-2 text-sm font-semibold text-gray-700">Identificación y fuente</legend>
              <label className="md:col-span-2">
                <span className="text-xs text-gray-600">Dirección *</span>
                <input className={input} value={form.address} onChange={set("address")} required />
              </label>
              <label>
                <span className="text-xs text-gray-600">Tipo de dato</span>
                <select className={input} value={form.sourceType} onChange={set("sourceType")}>
                  <option value="OFFER">Oferta</option>
                  <option value="SALE">Venta cerrada</option>
                  <option value="APPRAISAL">Avalúo</option>
                </select>
              </label>
              <label>
                <span className="text-xs text-gray-600">Fuente *</span>
                <input className={input} value={form.source} onChange={set("source")} placeholder="Portal, corredor…" required />
              </label>
              <label>
                <span className="text-xs text-gray-600">URL del anuncio</span>
                <input className={input} value={form.sourceUrl} onChange={set("sourceUrl")} placeholder="https://…" />
              </label>
              <label>
                <span className="text-xs text-gray-600">Contacto</span>
                <input className={input} value={form.contactInfo} onChange={set("contactInfo")} />
              </label>
              <label>
                <span className="text-xs text-gray-600">Latitud</span>
                <input className={input} value={form.latitude} onChange={set("latitude")} inputMode="decimal" />
              </label>
              <label>
                <span className="text-xs text-gray-600">Longitud</span>
                <input className={input} value={form.longitude} onChange={set("longitude")} inputMode="decimal" />
              </label>
              <label>
                <span className="text-xs text-gray-600">Distancia (m) si no hay coordenadas</span>
                <input className={input} value={form.distance} onChange={set("distance")} inputMode="decimal" />
              </label>
              <label>
                <span className="text-xs text-gray-600">Fecha de publicación / venta</span>
                <input type="date" className={input} value={form.listingDate} onChange={set("listingDate")} />
              </label>
            </fieldset>

            <fieldset className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <legend className="mb-2 text-sm font-semibold text-gray-700">Características</legend>
              <label>
                <span className="text-xs text-gray-600">Precio (USD) *</span>
                <input className={input} value={form.price} onChange={set("price")} inputMode="decimal" required />
              </label>
              <label>
                <span className="text-xs text-gray-600">Área de referencia (m²) *</span>
                <input className={input} value={form.area} onChange={set("area")} inputMode="decimal" required />
              </label>
              <label>
                <span className="text-xs text-gray-600">Área de terreno (m²)</span>
                <input className={input} value={form.landArea} onChange={set("landArea")} inputMode="decimal" />
              </label>
              <label>
                <span className="text-xs text-gray-600">Año de construcción</span>
                <input className={input} value={form.yearBuilt} onChange={set("yearBuilt")} inputMode="numeric" />
              </label>
              <label>
                <span className="text-xs text-gray-600">Dormitorios</span>
                <input className={input} value={form.bedrooms} onChange={set("bedrooms")} inputMode="numeric" />
              </label>
              <label>
                <span className="text-xs text-gray-600">Baños</span>
                <input className={input} value={form.bathrooms} onChange={set("bathrooms")} inputMode="numeric" />
              </label>
              <label className="col-span-2">
                <span className="text-xs text-gray-600">Estado de conservación</span>
                <select className={input} value={form.conservationState} onChange={set("conservationState")}>
                  <option value="">—</option>
                  <option value="EXCELLENT">Excelente</option>
                  <option value="GOOD">Bueno</option>
                  <option value="REGULAR">Regular</option>
                  <option value="POOR">Malo</option>
                  <option value="VERY_POOR">Muy malo</option>
                </select>
              </label>
              <p className="col-span-2 text-xs text-gray-500 md:col-span-4">
                El área de referencia debe ser comparable con la del inmueble valorado: {subject.referenceAreaLabel}.
              </p>
            </fieldset>

            <fieldset className="grid grid-cols-2 gap-3 md:grid-cols-3">
              <legend className="mb-2 text-sm font-semibold text-gray-700">
                Factores de homologación (0,5 – 1,5)
              </legend>
              {FACTORS.map((f) => (
                <label key={f.key} title={f.help}>
                  <span className="text-xs text-gray-600">{f.label}</span>
                  <input className={input} value={form[f.key]} onChange={set(f.key)} inputMode="decimal" />
                  <span className="text-[11px] leading-tight text-gray-400">{f.help}</span>
                </label>
              ))}
              <label className="col-span-2 md:col-span-3">
                <span className="text-xs text-gray-600">Justificación de los ajustes</span>
                <textarea className={input} rows={2} value={form.adjustmentNotes} onChange={set("adjustmentNotes")} />
              </label>
            </fieldset>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-blue-50 p-3 text-sm">
              <span>
                $/m²: <strong>{usd(ppm2, 2)}</strong> · Factor total:{" "}
                <strong className={totalFactor < 0.7 || totalFactor > 1.3 ? "text-red-600" : ""}>
                  {totalFactor.toFixed(3)}
                </strong>{" "}
                · Homologado: <strong>{usd(ppm2 ? ppm2 * totalFactor : null, 2)}</strong>
              </span>
              <label className="flex items-center space-x-2">
                <input
                  type="checkbox"
                  checked={form.included}
                  onChange={(e) => setForm((s) => ({ ...s, included: e.target.checked }))}
                />
                <span>Incluir en el cálculo</span>
              </label>
            </div>

            <div className="flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending || updateMutation.isPending}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {createMutation.isPending || updateMutation.isPending ? "Guardando…" : "Guardar"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className="rounded-lg bg-gray-50 p-3">
      <div className="text-xs text-gray-500">{label}</div>
      <div className={`text-lg font-bold ${className}`}>{value}</div>
    </div>
  );
}
