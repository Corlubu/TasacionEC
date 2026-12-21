import { useState } from "react";
import { Loader2, Send, X } from "lucide-react";
import { INDEPENDENCE_TEXT } from "~/server/valuation/compliance";

/**
 * Envío a revisión con las declaraciones obligatorias del perito: haber
 * revisado los textos de la IA y la declaración de independencia.
 */
export function SubmitForReviewModal({
  onClose,
  onSubmit,
  isPending,
}: {
  onClose: () => void;
  onSubmit: (declarations: { textsReviewed: boolean; independence: boolean }) => void;
  isPending: boolean;
}) {
  const [textsReviewed, setTextsReviewed] = useState(false);
  const [independence, setIndependence] = useState(false);
  const ready = textsReviewed && independence;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div role="dialog" aria-label="Enviar a revisión" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-xl font-bold text-gray-900">Enviar a revisión</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Cerrar">
            <X className="h-6 w-6" />
          </button>
        </div>
        <p className="mb-4 text-sm text-gray-600">
          Un supervisor revisará el informe. Antes de enviarlo confirma:
        </p>
        <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 p-3">
          <input
            type="checkbox"
            checked={textsReviewed}
            onChange={(e) => setTextsReviewed(e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-800">
            Revisé los textos redactados por la IA (entorno, descripción técnica
            y justificación) y corregí lo necesario. Asumo su contenido.
          </span>
        </label>
        <label className="mb-6 flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 p-3">
          <input
            type="checkbox"
            checked={independence}
            onChange={(e) => setIndependence(e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-800">
            <strong>Declaración de independencia.</strong> {INDEPENDENCE_TEXT}
          </span>
        </label>
        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 font-semibold text-gray-700 hover:bg-gray-50">
            Cancelar
          </button>
          <button
            onClick={() => onSubmit({ textsReviewed, independence })}
            disabled={!ready || isPending}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Enviar a revisión
          </button>
        </div>
      </div>
    </div>
  );
}
