import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  BadgeCheck,
  Download,
  FileSignature,
  FileText,
  History,
  Loader2,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useTRPC, useTRPCClient } from "~/trpc/react";

type PanelReport = {
  id: number;
  status: string;
  version: number;
  generatedAt: Date | string | null;
  pdfKey: string | null;
  sealedPdfKey: string | null;
  signedPdfKey: string | null;
  verificationCode: string | null;
  sealedPdfHash: string | null;
  signedPdfHash: string | null;
  signedAt: Date | string | null;
  supersededAt: Date | string | null;
  revisionReason: string | null;
  validUntil?: Date | string | null;
};

const STATUS_LABELS: Record<string, string> = {
  GENERATING: "Generando",
  DRAFT: "Borrador",
  PENDING_APPROVAL: "En revisión",
  APPROVED: "Aprobado",
  REJECTED: "Rechazado",
};

const fmtDate = (d: Date | string | null) =>
  d ? new Date(d).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" }) : "—";

export function ReportDocumentPanel({
  report,
  propertyId,
  isAuthor,
  onChanged,
}: {
  report: PanelReport;
  propertyId: number;
  isAuthor: boolean;
  onChanged: () => void;
}) {
  const trpc = useTRPC();
  const client = useTRPCClient();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const hasDocument = !!(report.pdfKey || report.sealedPdfKey || report.signedPdfKey);
  // La clave incluye el estado para pedir una URL nueva al aprobar o firmar.
  const docQuery = useQuery({
    ...trpc.getReportDocumentUrl.queryOptions({ reportId: report.id }),
    enabled: hasDocument,
    // Las URLs firmadas duran 1 h: se renuevan antes.
    staleTime: 30 * 60 * 1000,
  });
  const versionsQuery = useQuery(
    trpc.getReportVersions.queryOptions({ propertyId }),
  );

  const generatePdf = useMutation(
    trpc.generatePDF.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(
          trpc.getReportDocumentUrl.queryKey({ reportId: report.id }),
          { url: data.pdfUrl, kind: data.kind },
        );
        onChanged();
        toast.success(
          data.kind === "DRAFT" ? "Borrador generado" : "Documento listo",
        );
      },
      onError: (e) => toast.error(e.message || "Error al generar el PDF"),
    }),
  );

  const doc = docQuery.data;
  const isSealed = !!report.sealedPdfKey;

  const openDocument = () => {
    if (doc?.url) window.open(doc.url, "_blank", "noopener");
  };

  const uploadSigned = async (file: File) => {
    if (file.type && file.type !== "application/pdf") {
      toast.error("Selecciona un archivo PDF.");
      return;
    }
    setUploading(true);
    const id = toast.loading("Subiendo y verificando el PDF firmado...");
    try {
      const { uploadUrl, objectKey } = await client.requestSignedPdfUpload.mutate({
        reportId: report.id,
      });
      const res = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: file,
      });
      if (!res.ok) throw new Error("No se pudo subir el archivo.");
      await client.confirmSignedPdf.mutate({ reportId: report.id, objectKey });
      toast.success("PDF firmado verificado y registrado.", { id });
      await queryClient.invalidateQueries({
        queryKey: trpc.getReportDocumentUrl.queryKey({ reportId: report.id }),
      });
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error al subir el PDF", { id });
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  // La pestaña se abre en el mismo gesto del usuario (antes de cualquier
  // await) para que el navegador no la bloquee; luego recibe la URL firmada.
  const openVersionPdf = async (reportId: number) => {
    const w = window.open("", "_blank");
    const d = await client.getReportDocumentUrl.query({ reportId }).catch(() => null);
    if (d?.url && w) {
      w.location.href = d.url;
    } else {
      w?.close();
      toast.error("Este informe no tiene PDF generado.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-bold text-gray-900">
              <FileText className="h-5 w-5 text-blue-600" />
              Documento del informe N.º {report.id} · versión {report.version}
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Generado el {fmtDate(report.generatedAt)}
              {report.revisionReason && (
                <> · Revisión: {report.revisionReason}</>
              )}
            </p>
            {report.supersededAt && (
              <p className="mt-2 rounded bg-amber-50 px-3 py-1 text-sm font-medium text-amber-800">
                Reemplazado por una versión posterior el {fmtDate(report.supersededAt)}.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            {!isSealed && (
              <button
                onClick={() => generatePdf.mutate({ reportId: report.id })}
                disabled={generatePdf.isPending || report.status === "GENERATING"}
                className="flex items-center gap-2 rounded-lg border border-blue-600 px-4 py-2 font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50"
              >
                {generatePdf.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                {report.pdfKey ? "Regenerar borrador" : "Generar borrador PDF"}
              </button>
            )}
            {doc?.url && (
              <button
                onClick={openDocument}
                className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700"
              >
                <Download className="h-4 w-4" />
                {doc.kind === "SIGNED"
                  ? "Descargar PDF firmado"
                  : doc.kind === "SEALED"
                    ? "Descargar PDF aprobado"
                    : "Abrir borrador"}
              </button>
            )}
          </div>
        </div>

        {isSealed ? (
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-green-200 bg-green-50 p-4">
              <div className="flex items-center gap-2 font-semibold text-green-800">
                <ShieldCheck className="h-5 w-5" /> Aprobado y sellado
              </div>
              <p className="mt-2 text-sm text-green-900">
                Código de verificación:{" "}
                <span className="font-mono text-base font-bold">
                  {report.verificationCode}
                </span>
              </p>
              <a
                href={`/verify/${report.verificationCode}`}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block text-sm font-medium text-green-700 underline"
              >
                Abrir página pública de verificación
              </a>
              {report.validUntil && (
                <p
                  className={`mt-2 text-sm font-medium ${
                    new Date(report.validUntil) < new Date() ? "text-red-700" : "text-green-900"
                  }`}
                >
                  {new Date(report.validUntil) < new Date() ? "Vencido el " : "Vigente hasta el "}
                  {new Date(report.validUntil).toLocaleDateString("es-EC", { dateStyle: "long" })}
                </p>
              )}
              <p className="mt-2 break-all font-mono text-[11px] text-green-900/70">
                SHA-256: {report.sealedPdfHash}
              </p>
            </div>

            <div className="rounded-lg border border-gray-200 p-4">
              <div className="flex items-center gap-2 font-semibold text-gray-900">
                <FileSignature className="h-5 w-5 text-purple-600" /> Firma electrónica
              </div>
              {report.signedPdfKey ? (
                <>
                  <p className="mt-2 flex items-center gap-1 text-sm text-gray-700">
                    <BadgeCheck className="h-4 w-4 text-green-600" />
                    PDF firmado registrado el {fmtDate(report.signedAt)}
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-gray-500">
                    SHA-256: {report.signedPdfHash}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-gray-600">
                  Descarga el PDF aprobado, fírmalo con tu certificado (FirmaEC u
                  otra aplicación acreditada) sin modificarlo y súbelo aquí. Se
                  comprueba que el firmado contenga exactamente el documento
                  sellado.
                </p>
              )}
              {isAuthor && (
                <>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadSigned(f);
                    }}
                  />
                  <button
                    onClick={() => fileInput.current?.click()}
                    disabled={uploading}
                    className="mt-3 flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-50"
                  >
                    {uploading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="h-4 w-4" />
                    )}
                    {report.signedPdfKey ? "Reemplazar PDF firmado" : "Subir PDF firmado"}
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
            Los borradores llevan la marca de agua «BORRADOR — SIN VALIDEZ». Al
            aprobarse, el sistema emite el PDF definitivo con código de
            verificación y QR; ese documento ya no se regenera.
          </p>
        )}

        {doc?.url && (
          <div className="mt-6 h-[700px] w-full overflow-hidden rounded-xl border border-gray-200">
            <iframe
              src={`${doc.url}#toolbar=0`}
              className="h-full w-full border-0"
              title="Visor del informe PDF"
            />
          </div>
        )}
      </div>

      {versionsQuery.data && versionsQuery.data.length > 1 && (
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 font-bold text-gray-900">
            <History className="h-5 w-5 text-gray-500" /> Historial de informes
          </h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase text-gray-500">
                <th className="py-2">Informe</th>
                <th>Versión</th>
                <th>Estado</th>
                <th>Valor final</th>
                <th>Aprobado</th>
                <th>Código</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {versionsQuery.data.map((v) => (
                <tr key={v.id} className={v.id === report.id ? "bg-blue-50" : ""}>
                  <td className="py-2">N.º {v.id}</td>
                  <td>{v.version}</td>
                  <td>
                    {STATUS_LABELS[v.status] ?? v.status}
                    {v.supersededAt && " (reemplazado)"}
                  </td>
                  <td>
                    {v.finalValue != null
                      ? `$${Math.round(v.finalValue).toLocaleString("es-EC")}`
                      : "—"}
                  </td>
                  <td>{fmtDate(v.approvedAt)}</td>
                  <td className="font-mono text-xs">{v.verificationCode ?? "—"}</td>
                  <td className="text-right">
                    <button
                      className="text-blue-600 hover:text-blue-800"
                      title="Abrir PDF"
                      onClick={() => void openVersionPdf(v.id)}
                    >
                      <Download className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
