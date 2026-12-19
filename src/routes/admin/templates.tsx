import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { FileStack, Loader2, Pencil, Plus, X } from "lucide-react";
import { DashboardLayout } from "~/components/DashboardLayout";
import { useAuthStore } from "~/stores/auth-store";
import { useTRPC } from "~/trpc/react";

export const Route = createFileRoute("/admin/templates")({
  component: TemplatesAdminPage,
});

type Purpose =
  | "MORTGAGE_LOAN"
  | "PURCHASE_SALE"
  | "INSURANCE"
  | "LEGAL_LITIGATION"
  | "INHERITANCE"
  | "ASSET_VALUATION"
  | "OTHER";

const PURPOSES: Record<Purpose, string> = {
  MORTGAGE_LOAN: "Crédito hipotecario",
  PURCHASE_SALE: "Compraventa",
  INSURANCE: "Seguros",
  LEGAL_LITIGATION: "Judicial",
  INHERITANCE: "Sucesión",
  ASSET_VALUATION: "Valoración de activos",
  OTHER: "Otro",
};

type Form = {
  id?: number;
  active: boolean;
  name: string;
  purpose: Purpose | "";
  institution: string;
  scopeText: string;
  limitingConditions: string;
  certificationText: string;
  footerText: string;
  validityMonths: number;
  isDefault: boolean;
};

function TemplatesAdminPage() {
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuthStore();
  const trpc = useTRPC();
  const [form, setForm] = useState<Form | null>(null);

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

  const list = useQuery(
    trpc.listReportTemplates.queryOptions({ includeInactive: true }),
  );
  const onError = (e: { message?: string }) => toast.error(e.message || "Error");
  const onSaved = () => {
    toast.success("Plantilla guardada");
    setForm(null);
    void list.refetch();
  };
  const create = useMutation(trpc.createReportTemplate.mutationOptions({ onSuccess: onSaved, onError }));
  const update = useMutation(trpc.updateReportTemplate.mutationOptions({ onSuccess: onSaved, onError }));

  const startNew = () => {
    const d = list.data?.systemDefault;
    setForm({
      active: true,
      name: "",
      purpose: "",
      institution: "",
      scopeText: d?.scopeText ?? "",
      limitingConditions: d?.limitingConditions ?? "",
      certificationText: d?.certificationText ?? "",
      footerText: "",
      validityMonths: 12,
      isDefault: false,
    });
  };

  const save = () => {
    if (!form) return;
    const payload = {
      name: form.name,
      purpose: form.purpose || null,
      institution: form.institution.trim() || null,
      scopeText: form.scopeText,
      limitingConditions: form.limitingConditions,
      certificationText: form.certificationText,
      footerText: form.footerText.trim() || null,
      validityMonths: form.validityMonths,
      isDefault: form.isDefault,
    };
    if (form.id) update.mutate({ ...payload, id: form.id, active: form.active });
    else create.mutate(payload);
  };

  const field = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

  return (
    <DashboardLayout>
      <div className="p-6 lg:p-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-3xl font-bold text-gray-900">
              <FileStack className="h-7 w-7 text-blue-600" /> Plantillas de informe
            </h1>
            <p className="mt-1 text-gray-600">
              Textos de alcance, condiciones limitantes y declaración del perito por
              banco o propósito. Cada informe guarda una copia al generarse: editar
              una plantilla no cambia informes ya emitidos.
            </p>
          </div>
          <button
            onClick={startNew}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" /> Nueva plantilla
          </button>
        </div>

        {list.isLoading ? (
          <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        ) : (
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-4 py-3">Nombre</th>
                  <th>Propósito</th>
                  <th>Institución</th>
                  <th>Estado</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                <tr className="text-gray-500">
                  <td className="px-4 py-3">Plantilla general (sistema)</td>
                  <td>Cualquiera</td>
                  <td>—</td>
                  <td>Se usa si no hay ninguna predeterminada</td>
                  <td />
                </tr>
                {list.data?.templates.map((t) => (
                  <tr key={t.id} className={t.active ? "" : "text-gray-400"}>
                    <td className="px-4 py-3 font-medium">{t.name}</td>
                    <td>{t.purpose ? PURPOSES[t.purpose as Purpose] : "Cualquiera"}</td>
                    <td>{t.institution ?? "—"}</td>
                    <td>
                      {!t.active ? "Inactiva" : t.isDefault ? "Predeterminada" : "Activa"}
                    </td>
                    <td className="pr-4 text-right">
                      <button
                        onClick={() =>
                          setForm({
                            id: t.id,
                            active: t.active,
                            name: t.name,
                            purpose: (t.purpose as Purpose | null) ?? "",
                            institution: t.institution ?? "",
                            scopeText: t.scopeText,
                            limitingConditions: t.limitingConditions,
                            certificationText: t.certificationText,
                            footerText: t.footerText ?? "",
                            validityMonths: t.validityMonths,
                            isDefault: t.isDefault,
                          })
                        }
                        className="text-blue-600 hover:text-blue-800"
                        title="Editar"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4">
          <div className="my-8 w-full max-w-3xl rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-bold">{form.id ? "Editar plantilla" : "Nueva plantilla"}</h2>
              <button onClick={() => setForm(null)}>
                <X className="h-5 w-5 text-gray-500" />
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="md:col-span-1">
                <span className="text-xs text-gray-600">Nombre *</span>
                <input className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label>
                <span className="text-xs text-gray-600">Propósito</span>
                <select className={field} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value as Purpose | "" })}>
                  <option value="">Cualquiera</option>
                  {Object.entries(PURPOSES).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="text-xs text-gray-600">Institución</span>
                <input className={field} value={form.institution} onChange={(e) => setForm({ ...form, institution: e.target.value })} placeholder="p. ej. Banco del Pacífico" />
              </label>
            </div>
            <label className="mt-3 block">
              <span className="text-xs text-gray-600">
                Propósito y alcance * — marcadores: {"{proposito}"}, {"{institucion}"}
              </span>
              <textarea className={field} rows={3} value={form.scopeText} onChange={(e) => setForm({ ...form, scopeText: e.target.value })} />
            </label>
            <label className="mt-3 block">
              <span className="text-xs text-gray-600">
                Condiciones limitantes generales * (una por línea; las que dependen de los datos las agrega el sistema)
              </span>
              <textarea className={field} rows={8} value={form.limitingConditions} onChange={(e) => setForm({ ...form, limitingConditions: e.target.value })} />
            </label>
            <label className="mt-3 block">
              <span className="text-xs text-gray-600">Declaración / certificación del perito *</span>
              <textarea className={field} rows={4} value={form.certificationText} onChange={(e) => setForm({ ...form, certificationText: e.target.value })} />
            </label>
            <label className="mt-3 block">
              <span className="text-xs text-gray-600">Nota final (opcional)</span>
              <textarea className={field} rows={2} value={form.footerText} onChange={(e) => setForm({ ...form, footerText: e.target.value })} />
            </label>
            <label className="mt-3 block max-w-xs">
              <span className="text-xs text-gray-600">Vigencia del avalúo (meses desde la aprobación) *</span>
              <input
                type="number"
                min={1}
                max={36}
                className={field}
                value={form.validityMonths}
                onChange={(e) => setForm({ ...form, validityMonths: Number(e.target.value) || 1 })}
              />
            </label>
            <div className="mt-3 flex flex-wrap gap-6 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />
                Predeterminada para este propósito
              </label>
              {form.id && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                  Activa
                </label>
              )}
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-gray-600 hover:bg-gray-100">
                Cancelar
              </button>
              <button
                onClick={save}
                disabled={create.isPending || update.isPending}
                className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {(create.isPending || update.isPending) && <Loader2 className="h-4 w-4 animate-spin" />}
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
