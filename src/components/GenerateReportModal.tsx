import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { AlertTriangle, Loader2, Sparkles, X } from "lucide-react";
import { useTRPC } from "~/trpc/react";

type Quality = "ECONOMIC" | "STANDARD" | "GOOD" | "LUXURY";
const QUALITY_LABELS: Record<Quality, string> = {
  ECONOMIC: "Económica",
  STANDARD: "Estándar",
  GOOD: "Buena",
  LUXURY: "Lujo",
};

const usd = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `$${Math.round(n).toLocaleString("es-EC")}`;
const num = (s: string) => {
  const v = parseFloat(s.replace(",", "."));
  return Number.isFinite(v) ? v : undefined;
};

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function GenerateReportModal({
  propertyId,
  onClose,
  onGenerated,
}: {
  propertyId: number;
  onClose: () => void;
  onGenerated: () => void;
}) {
  const trpc = useTRPC();
  const inputsQuery = useQuery(trpc.getValuationInputs.queryOptions({ propertyId }));
  const data = inputsQuery.data;

  const [depreciationMethod, setDepreciationMethod] = useState<"Ross-Heidecke" | "Lineal">("Ross-Heidecke");
  const [quality, setQuality] = useState<Quality>("STANDARD");
  const [costMode, setCostMode] = useState<"table" | "manual">("table");
  const [manualCost, setManualCost] = useState("");
  const [manualCostSource, setManualCostSource] = useState("");
  const [landMode, setLandMode] = useState<"table" | "manual">("table");
  const [zoneId, setZoneId] = useState<string>("");
  const [manualLand, setManualLand] = useState("");
  const [manualLandSource, setManualLandSource] = useState("");
  const [residual, setResidual] = useState("0");
  const [useIncome, setUseIncome] = useState(false);
  const [rent, setRent] = useState("");
  const [vacancy, setVacancy] = useState("5");
  const [opex, setOpex] = useState("25");
  const [capRate, setCapRate] = useState("8");
  const [wMarket, setWMarket] = useState("70");
  const [wCost, setWCost] = useState("30");
  const [wIncome, setWIncome] = useState("0");
  const [realization, setRealization] = useState("80");
  const [notes, setNotes] = useState("");
  const [cadastral, setCadastral] = useState("");
  const [initialized, setInitialized] = useState(false);
  const [templateId, setTemplateId] = useState<string>("");
  const [revisionReason, setRevisionReason] = useState("");
  const templatesQuery = useQuery(trpc.listReportTemplates.queryOptions());
  // Si ya hay un informe aprobado vigente, el nuevo será una revisión que lo
  // reemplace al aprobarse (el servidor aplica la misma regla).
  const versionsQuery = useQuery(trpc.getReportVersions.queryOptions({ propertyId }));
  const revisionOf =
    versionsQuery.data?.find((v) => v.status === "APPROVED" && !v.supersededAt) ?? null;

  const selectedRate = data?.constructionRates.find((r) => r.quality === quality)?.rate ?? null;

  // Valores iniciales razonables según lo que haya disponible.
  useEffect(() => {
    if (!data || initialized) return;
    if (data.market.value === null) {
      setWMarket("0");
      setWCost("100");
    }
    if (data.landZones.length === 0) setLandMode("manual");
    if (data.landZones.length === 1) setZoneId(String(data.landZones[0]!.id));
    setInitialized(true);
  }, [data, initialized]);

  useEffect(() => {
    if (data && !selectedRate && costMode === "table") setCostMode("manual");
  }, [data, selectedRate, costMode]);

  const input = useMemo(
    () => ({
      propertyId,
      depreciationMethod,
      constructionQuality: quality,
      constructionCost:
        costMode === "manual"
          ? { manualCostPerM2: num(manualCost), manualSource: manualCostSource || undefined }
          : { rateId: selectedRate?.id },
      land:
        landMode === "manual"
          ? { manualValuePerM2: num(manualLand), manualSource: manualLandSource || undefined }
          : { zoneId: zoneId ? Number(zoneId) : undefined },
      residualValuePercent: num(residual) ?? 0,
      income:
        useIncome && num(rent)
          ? {
              monthlyRent: num(rent)!,
              vacancyPercent: num(vacancy) ?? 0,
              operatingExpensesPercent: num(opex) ?? 0,
              capitalizationRate: num(capRate) ?? 8,
            }
          : undefined,
      weights: {
        market: num(wMarket) ?? 0,
        cost: num(wCost) ?? 0,
        income: useIncome ? (num(wIncome) ?? 0) : 0,
      },
      realizationPercent: num(realization) ?? 80,
      reconciliationNotes: notes,
      cadastralValue: num(cadastral),
    }),
    [propertyId, depreciationMethod, quality, costMode, manualCost, manualCostSource, selectedRate?.id, landMode, manualLand, manualLandSource, zoneId, residual, useIncome, rent, vacancy, opex, capRate, wMarket, wCost, wIncome, realization, notes, cadastral],
  );

  // La vista previa no depende de la justificación (texto).
  const previewKey = useDebounced({ ...input, reconciliationNotes: undefined }, 400);
  const preview = useQuery(
    trpc.previewValuation.queryOptions(previewKey, { enabled: !!data, placeholderData: (p) => p }),
  );

  const generate = useMutation(
    trpc.generateReport.mutationOptions({
      onSuccess: () => {
        toast.success("¡Informe generado!");
        onGenerated();
      },
      onError: (e) => toast.error(e.message || "Error al generar el informe"),
    }),
  );

  const weightSum = input.weights.market + input.weights.cost + input.weights.income;
  const p = preview.data;
  const revisionOk = !revisionOf || revisionReason.trim().length >= 20;
  const canSubmit =
    !!p &&
    p.errors.length === 0 &&
    notes.trim().length >= 30 &&
    revisionOk &&
    !generate.isPending;

  const field = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-blue-500";
  const section = "space-y-3 rounded-lg border border-gray-200 p-4";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="my-8 w-full max-w-5xl rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b p-5">
          <h2 className="text-xl font-bold text-gray-900">Generar informe de valoración</h2>
          <button onClick={onClose}>
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        {inputsQuery.isLoading || !data ? (
          <div className="flex justify-center p-12">
            <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              {/* Mercado */}
              <div className={section}>
                <h3 className="font-semibold text-gray-800">1. Enfoque de mercado</h3>
                <p className="text-sm text-gray-600">
                  {data.market.count} comparable(s) incluidos · media {usd(data.market.meanPricePerM2)}/m² ·
                  valor indicado <strong>{usd(data.market.value)}</strong>
                  {data.market.coefficientOfVariation !== null &&
                    ` · CV ${(data.market.coefficientOfVariation * 100).toFixed(1)} %`}
                </p>
                <p className="text-xs text-gray-500">Se gestiona en la pestaña «Comparables».</p>
              </div>

              {/* Costo */}
              <div className={section}>
                <h3 className="font-semibold text-gray-800">2. Enfoque de costo</h3>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <label>
                    <span className="text-xs text-gray-600">Calidad de construcción</span>
                    <select className={field} value={quality} onChange={(e) => { setQuality(e.target.value as Quality); setCostMode("table"); }}>
                      {(Object.keys(QUALITY_LABELS) as Quality[]).map((q) => (
                        <option key={q} value={q}>{QUALITY_LABELS[q]}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="text-xs text-gray-600">Método de depreciación</span>
                    <select className={field} value={depreciationMethod} onChange={(e) => setDepreciationMethod(e.target.value as "Ross-Heidecke" | "Lineal")}>
                      <option value="Ross-Heidecke">Ross-Heidecke</option>
                      <option value="Lineal">Lineal</option>
                    </select>
                  </label>
                </div>

                <div className="rounded bg-gray-50 p-3 text-sm">
                  <div className="mb-2 flex space-x-4">
                    <label className="flex items-center space-x-1">
                      <input type="radio" checked={costMode === "table"} disabled={!selectedRate} onChange={() => setCostMode("table")} />
                      <span>Tabla paramétrica</span>
                    </label>
                    <label className="flex items-center space-x-1">
                      <input type="radio" checked={costMode === "manual"} onChange={() => setCostMode("manual")} />
                      <span>Valor manual</span>
                    </label>
                  </div>
                  {costMode === "table" ? (
                    selectedRate ? (
                      <p>
                        Costo de reposición nuevo: <strong>{usd(selectedRate.costPerM2)}/m²</strong> ({selectedRate.city ?? "Nacional"}) — {selectedRate.source}
                      </p>
                    ) : (
                      <p className="text-amber-700">No hay tarifa vigente para esta calidad y tipo de inmueble.</p>
                    )
                  ) : (
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                      <input className={field} placeholder="USD/m²" value={manualCost} onChange={(e) => setManualCost(e.target.value)} inputMode="decimal" />
                      <input className={`${field} md:col-span-2`} placeholder="Fuente (obligatoria)" value={manualCostSource} onChange={(e) => setManualCostSource(e.target.value)} />
                    </div>
                  )}
                </div>

                <div className="rounded bg-gray-50 p-3 text-sm">
                  <div className="mb-2 flex space-x-4">
                    <label className="flex items-center space-x-1">
                      <input type="radio" checked={landMode === "table"} disabled={data.landZones.length === 0} onChange={() => setLandMode("table")} />
                      <span>Zona de valor del suelo</span>
                    </label>
                    <label className="flex items-center space-x-1">
                      <input type="radio" checked={landMode === "manual"} onChange={() => setLandMode("manual")} />
                      <span>Valor manual</span>
                    </label>
                  </div>
                  {landMode === "table" ? (
                    <select className={field} value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                      <option value="">Selecciona la zona…</option>
                      {data.landZones.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.sector} — {usd(z.valuePerM2)}/m² ({z.source})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                      <input className={field} placeholder="USD/m²" value={manualLand} onChange={(e) => setManualLand(e.target.value)} inputMode="decimal" />
                      <input className={`${field} md:col-span-2`} placeholder="Fuente (obligatoria)" value={manualLandSource} onChange={(e) => setManualLandSource(e.target.value)} />
                    </div>
                  )}
                  {data.landZones.length === 0 && (
                    <p className="mt-1 text-xs text-gray-500">No hay zonas cargadas para {data.property.city}.</p>
                  )}
                </div>
                <label className="block w-48">
                  <span className="text-xs text-gray-600">Valor residual de la construcción (%)</span>
                  <input className={field} value={residual} onChange={(e) => setResidual(e.target.value)} inputMode="decimal" />
                </label>
                <p className="text-xs text-gray-500">
                  Edad {data.chronologicalAge ?? "no registrada"} años · vida útil {data.totalUsefulLife} años · obras adicionales {usd(data.additionalWorksValue)}
                </p>
              </div>

              {/* Renta */}
              <div className={section}>
                <label className="flex items-center space-x-2 font-semibold text-gray-800">
                  <input type="checkbox" checked={useIncome} onChange={(e) => setUseIncome(e.target.checked)} />
                  <span>3. Enfoque de renta (capitalización directa)</span>
                </label>
                {useIncome && (
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <label><span className="text-xs text-gray-600">Renta mensual (USD)</span><input className={field} value={rent} onChange={(e) => setRent(e.target.value)} inputMode="decimal" /></label>
                    <label><span className="text-xs text-gray-600">Vacancia y morosidad (%)</span><input className={field} value={vacancy} onChange={(e) => setVacancy(e.target.value)} inputMode="decimal" /></label>
                    <label><span className="text-xs text-gray-600">Gastos operativos (%)</span><input className={field} value={opex} onChange={(e) => setOpex(e.target.value)} inputMode="decimal" /></label>
                    <label><span className="text-xs text-gray-600">Tasa de capitalización (%)</span><input className={field} value={capRate} onChange={(e) => setCapRate(e.target.value)} inputMode="decimal" /></label>
                  </div>
                )}
              </div>

              {/* Conciliación */}
              <div className={section}>
                <h3 className="font-semibold text-gray-800">4. Conciliación</h3>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <label><span className="text-xs text-gray-600">Peso mercado (%)</span><input className={field} value={wMarket} onChange={(e) => setWMarket(e.target.value)} inputMode="decimal" /></label>
                  <label><span className="text-xs text-gray-600">Peso costo (%)</span><input className={field} value={wCost} onChange={(e) => setWCost(e.target.value)} inputMode="decimal" /></label>
                  <label><span className="text-xs text-gray-600">Peso renta (%)</span><input className={field} value={useIncome ? wIncome : "0"} disabled={!useIncome} onChange={(e) => setWIncome(e.target.value)} inputMode="decimal" /></label>
                  <label><span className="text-xs text-gray-600">Valor de realización (% del mercado)</span><input className={field} value={realization} onChange={(e) => setRealization(e.target.value)} inputMode="decimal" /></label>
                </div>
                <p className={`text-xs ${Math.abs(weightSum - 100) > 0.01 ? "text-red-600" : "text-gray-500"}`}>
                  Suma de pesos: {weightSum} %
                </p>
                <label className="block">
                  <span className="text-xs text-gray-600">
                    Justificación de la conciliación * (por qué estos pesos y este % de realización; la IA la desarrolla en el informe)
                  </span>
                  <textarea className={field} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <span className={`text-xs ${notes.trim().length < 30 ? "text-amber-600" : "text-gray-400"}`}>
                    {notes.trim().length}/30 caracteres mínimo
                  </span>
                </label>
                <label className="block w-60">
                  <span className="text-xs text-gray-600">Valor catastral (opcional)</span>
                  <input className={field} value={cadastral} onChange={(e) => setCadastral(e.target.value)} inputMode="decimal" />
                </label>
              </div>

              {/* Plantilla y versión */}
              <div className={section}>
                <h3 className="font-semibold text-gray-800">5. Plantilla y versión</h3>
                <label className="block">
                  <span className="text-xs text-gray-600">Plantilla del informe (alcance, condiciones limitantes y declaración)</span>
                  <select className={field} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                    <option value="">Automática (predeterminada para el propósito del avalúo)</option>
                    {templatesQuery.data?.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                        {t.institution ? ` — ${t.institution}` : ""}
                        {t.isDefault ? " (predeterminada)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {revisionOf ? (
                  <label className="block">
                    <span className="text-xs text-gray-600">
                      Motivo de la revisión * — este informe será la versión {revisionOf.version + 1} y, al aprobarse, reemplazará al informe N.º {revisionOf.id}
                    </span>
                    <textarea className={field} rows={3} value={revisionReason} onChange={(e) => setRevisionReason(e.target.value)} />
                    <span className={`text-xs ${revisionReason.trim().length < 20 ? "text-amber-600" : "text-gray-400"}`}>
                      {revisionReason.trim().length}/20 caracteres mínimo
                    </span>
                  </label>
                ) : (
                  <p className="text-xs text-gray-500">Versión 1 del informe de esta propiedad.</p>
                )}
              </div>
            </div>

            {/* Vista previa */}
            <div className="space-y-4">
              <div className="sticky top-4 space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
                <h3 className="flex items-center font-semibold text-blue-900">
                  Vista previa del cálculo
                  {preview.isFetching && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}
                </h3>
                {p && (
                  <>
                    <Row label="Mercado" value={usd(p.marketValue)} />
                    <Row label="Costo" value={usd(p.costValue)} />
                    {p.cost.replacementCostNew > 0 && (
                      <div className="pl-3 text-xs text-gray-600">
                        Terreno {usd(p.cost.landValue)} · Construcción nueva {usd(p.cost.replacementCostNew)} ·
                        Depreciación {p.cost.depreciationPercent?.toFixed(2)} % · Obras {usd(p.cost.additionalWorksValue)}
                      </div>
                    )}
                    <Row label="Renta" value={usd(p.incomeValue)} />
                    <div className="border-t border-blue-200 pt-2">
                      <Row label="Valor final" value={usd(p.finalValue)} strong />
                      <Row label="Valor de realización" value={usd(p.realizationValue)} />
                    </div>
                    {p.errors.length > 0 && (
                      <ul className="space-y-1 rounded bg-red-50 p-2 text-xs text-red-700">
                        {p.errors.map((e) => <li key={e}>✖ {e}</li>)}
                      </ul>
                    )}
                    {p.warnings.length > 0 && (
                      <ul className="space-y-1 rounded bg-amber-50 p-2 text-xs text-amber-800">
                        {p.warnings.map((w) => (
                          <li key={w} className="flex"><AlertTriangle className="mr-1 h-3 w-3 flex-shrink-0" />{w}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
                {preview.isError && <p className="text-xs text-red-600">{preview.error.message}</p>}
                <button
                  disabled={!canSubmit}
                  onClick={() =>
                    generate.mutate({
                      ...input,
                      reconciliationNotes: notes,
                      templateId: templateId ? Number(templateId) : null,
                      revisionReason: revisionOf ? revisionReason : undefined,
                    })
                  }
                  className="flex w-full items-center justify-center space-x-2 rounded-lg bg-gradient-to-r from-purple-600 to-pink-600 px-4 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {generate.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
                  <span>{generate.isPending ? "Generando con IA…" : "Generar informe"}</span>
                </button>
                <p className="text-xs text-gray-500">
                  La IA solo redacta: los valores son los de esta vista previa.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between text-sm ${strong ? "text-lg font-bold text-blue-900" : "text-gray-700"}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
