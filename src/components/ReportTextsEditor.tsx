import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Bot, CheckCircle2, Loader2, PencilLine, Save, Undo2 } from "lucide-react";
import { useTRPC } from "~/trpc/react";

type Texts = {
  environmentDescription: string;
  technicalDescription: string;
  valueJustification: string;
};

const FIELDS: { key: keyof Texts; label: string; hint: string }[] = [
  {
    key: "environmentDescription",
    label: "5. Descripción del entorno",
    hint: "Verifica servicios, vías, equipamiento y riesgos mencionados.",
  },
  {
    key: "technicalDescription",
    label: "6. Descripción técnica",
    hint: "Contrasta materiales, áreas y estado con lo observado en la inspección.",
  },
  {
    key: "valueJustification",
    label: "7. Justificación del valor",
    hint: "Comprueba que las cifras coincidan con el cálculo y la conciliación.",
  },
];

const fmt = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" }) : null;

/**
 * Revisión de los textos que redacta la IA. Es un documento legal: el perito
 * debe poder corregirlos antes de enviarlos a revisión. Para el resto de
 * usuarios (o fuera de borrador) se muestran en modo lectura.
 */
export function ReportTextsEditor({
  report,
  editable,
  onSaved,
}: {
  report: Texts & {
    id: number;
    textsEditedAt?: Date | string | null;
    textsReviewedAt?: Date | string | null;
  };
  editable: boolean;
  onSaved: () => void;
}) {
  const trpc = useTRPC();
  const initial: Texts = {
    environmentDescription: report.environmentDescription ?? "",
    technicalDescription: report.technicalDescription ?? "",
    valueJustification: report.valueJustification ?? "",
  };
  const [texts, setTexts] = useState<Texts>(initial);
  const [open, setOpen] = useState(false);

  // Si llega otra versión del informe, se descartan los cambios locales.
  useEffect(() => {
    setTexts({
      environmentDescription: report.environmentDescription ?? "",
      technicalDescription: report.technicalDescription ?? "",
      valueJustification: report.valueJustification ?? "",
    });
  }, [report.id, report.environmentDescription, report.technicalDescription, report.valueJustification]);

  const dirty = FIELDS.some((f) => texts[f.key] !== initial[f.key]);

  const save = useMutation(
    trpc.updateReportTexts.mutationOptions({
      onSuccess: () => {
        toast.success("Textos guardados. Regenera el borrador para ver los cambios en el PDF.");
        onSaved();
      },
      onError: (e) => toast.error(e.message || "No se pudieron guardar los textos"),
    }),
  );

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-bold text-gray-900">
            <Bot className="h-5 w-5 text-indigo-600" /> Textos redactados con IA
          </h3>
          <p className="mt-1 text-sm text-gray-600">
            La IA puede equivocarse o inventar datos. Léelos y corrígelos antes
            de enviar el informe a revisión: al enviarlo declaras que los
            revisaste.
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {report.textsEditedAt && (
              <span className="rounded-full bg-indigo-50 px-2 py-1 font-medium text-indigo-700">
                Editado por el perito el {fmt(report.textsEditedAt)}
              </span>
            )}
            {report.textsReviewedAt ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-1 font-medium text-green-700">
                <CheckCircle2 className="h-3 w-3" /> Revisado el {fmt(report.textsReviewedAt)}
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 px-2 py-1 font-medium text-amber-700">
                Pendiente de revisión del perito
              </span>
            )}
          </div>
        </div>
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-2 self-start rounded-lg border border-indigo-600 px-4 py-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50"
        >
          <PencilLine className="h-4 w-4" />
          {open ? "Ocultar textos" : editable ? "Revisar y editar" : "Ver textos"}
        </button>
      </div>

      {open && (
        <div className="mt-5 space-y-5">
          {FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="text-sm font-semibold text-gray-800">{f.label}</span>
              <span className="ml-2 text-xs text-gray-500">{f.hint}</span>
              <textarea
                value={texts[f.key]}
                readOnly={!editable}
                onChange={(e) => setTexts({ ...texts, [f.key]: e.target.value })}
                rows={9}
                aria-label={f.label}
                className="mt-1 w-full rounded-lg border border-gray-300 p-3 text-sm leading-relaxed focus:border-transparent focus:ring-2 focus:ring-indigo-500 read-only:bg-gray-50"
              />
              <span className="text-xs text-gray-400">{texts[f.key].length} caracteres</span>
            </label>
          ))}
          {editable && (
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setTexts(initial)}
                disabled={!dirty || save.isPending}
                className="flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                <Undo2 className="h-4 w-4" /> Descartar cambios
              </button>
              <button
                onClick={() => save.mutate({ reportId: report.id, ...texts })}
                disabled={!dirty || save.isPending}
                className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Guardar textos
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
