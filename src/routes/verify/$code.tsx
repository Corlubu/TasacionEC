import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  FileCheck2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useTRPC } from "~/trpc/react";

export const Route = createFileRoute("/verify/$code")({
  component: VerifyReportPage,
});

async function sha256OfFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const fmt = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleString("es-EC", { dateStyle: "long", timeStyle: "short" }) : "—";

/**
 * Página pública: quien recibió el informe (banco, juzgado, cliente) confirma
 * que fue emitido por el sistema y que su archivo no fue alterado. El archivo
 * se compara en el navegador: nunca se sube al servidor.
 */
function VerifyReportPage() {
  const { code } = Route.useParams();
  const trpc = useTRPC();
  const query = useQuery(trpc.verifyReport.queryOptions({ code }));
  const [fileResult, setFileResult] = useState<
    null | { name: string; match: "SEALED" | "SIGNED" | null }
  >(null);
  const [checking, setChecking] = useState(false);
  const data = query.data;

  const checkFile = async (file: File) => {
    if (!data?.found) return;
    setChecking(true);
    try {
      const hash = await sha256OfFile(file);
      setFileResult({
        name: file.name,
        match:
          hash === data.signedPdfHash
            ? "SIGNED"
            : hash === data.sealedPdfHash
              ? "SEALED"
              : null,
      });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-8 flex items-center gap-3">
          <div className="rounded-lg bg-blue-600 p-2">
            <Building2 className="h-6 w-6 text-white" />
          </div>
          <div>
            <div className="text-xl font-bold text-gray-900">TasaciónEC</div>
            <div className="text-sm text-gray-500">Verificación de informes de avalúo</div>
          </div>
        </div>

        {query.isLoading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          </div>
        ) : !data?.found ? (
          <div className="rounded-xl border border-red-200 bg-white p-8 shadow-sm">
            <div className="flex items-center gap-3 text-red-700">
              <ShieldAlert className="h-8 w-8" />
              <h1 className="text-xl font-bold">Código no válido</h1>
            </div>
            <p className="mt-3 text-gray-700">
              No existe un informe aprobado con el código{" "}
              <span className="font-mono font-semibold">{code}</span>. Revise que
              lo haya escrito tal como aparece en el informe. Si el código está
              impreso en un documento, ese documento no puede considerarse
              auténtico.
            </p>
            <Link to="/verify" className="mt-4 inline-block font-medium text-blue-600 underline">
              Probar otro código
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            <div
              className={`rounded-xl border bg-white p-8 shadow-sm ${data.superseded ? "border-amber-300" : data.validity === "VENCIDO" ? "border-amber-300" : "border-green-300"}`}
            >
              <div className={`flex items-center gap-3 ${data.superseded ? "text-amber-700" : "text-green-700"}`}>
                {data.superseded ? <AlertTriangle className="h-8 w-8" /> : <ShieldCheck className="h-8 w-8" />}
                <h1 className="text-xl font-bold">
                  {data.superseded
                    ? "Informe auténtico, pero REEMPLAZADO"
                    : data.validity === "VENCIDO"
                      ? "Informe auténtico, pero VENCIDO"
                      : "Informe auténtico y vigente"}
                </h1>
              </div>
              {!data.superseded && data.validity === "VENCIDO" && (
                <p className="mt-3 rounded bg-amber-50 p-3 text-sm text-amber-900">
                  La vigencia de este avalúo terminó el {fmt(data.validUntil)}. Para
                  decisiones actuales solicite una actualización.
                </p>
              )}
              {data.superseded && (
                <p className="mt-3 rounded bg-amber-50 p-3 text-sm text-amber-900">
                  Este informe fue reemplazado el {fmt(data.supersededAt)}
                  {data.replacement
                    ? ` por la versión ${data.replacement.version} (código ${data.replacement.verificationCode}).`
                    : "."}{" "}
                  Solicite la versión vigente.
                </p>
              )}
              <dl className="mt-6 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <Item label="Código" value={<span className="font-mono">{data.code}</span>} />
                <Item label="Informe" value={`N.º ${data.reportId} · versión ${data.version}`} />
                <Item label="Inmueble" value={`${data.property.type} en ${data.property.city}, ${data.property.state}`} />
                <Item
                  label="Valor final conciliado"
                  value={data.finalValue != null ? `$${Math.round(data.finalValue).toLocaleString("es-EC")}` : "—"}
                />
                <Item
                  label="Perito valuador"
                  value={`${data.appraiser}${data.appraiserRegistry ? ` · Reg. ${data.appraiserRegistry}` : ""}`}
                />
                <Item label="Aprobado por" value={data.approver ?? "—"} />
                <Item label="Fecha de aprobación" value={fmt(data.approvedAt)} />
                <Item
                  label="Vigencia"
                  value={
                    data.validUntil
                      ? `${data.validity === "VENCIDO" ? "Venció" : "Hasta"} el ${fmt(data.validUntil)}`
                      : "—"
                  }
                />
                <Item
                  label="Firma electrónica"
                  value={data.signedAt ? `Registrada el ${fmt(data.signedAt)}` : "No registrada"}
                />
              </dl>
            </div>

            <div className="rounded-xl border border-gray-200 bg-white p-8 shadow-sm">
              <h2 className="flex items-center gap-2 text-lg font-bold text-gray-900">
                <FileCheck2 className="h-5 w-5 text-blue-600" />
                Comprobar el archivo recibido
              </h2>
              <p className="mt-2 text-sm text-gray-600">
                Seleccione el PDF que recibió. Se calcula su huella SHA-256 en su
                propio navegador (el archivo no se envía a ningún servidor) y se
                compara con la del documento emitido.
              </p>
              <input
                type="file"
                accept="application/pdf"
                className="mt-4 block w-full text-sm"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void checkFile(f);
                }}
              />
              {checking && <Loader2 className="mt-4 h-5 w-5 animate-spin text-blue-600" />}
              {fileResult && !checking && (
                <div
                  className={`mt-4 rounded-lg p-4 text-sm ${fileResult.match ? "bg-green-50 text-green-900" : "bg-red-50 text-red-900"}`}
                >
                  {fileResult.match ? (
                    <p className="flex items-center gap-2 font-semibold">
                      <BadgeCheck className="h-5 w-5" />
                      «{fileResult.name}» es idéntico al documento{" "}
                      {fileResult.match === "SIGNED" ? "firmado electrónicamente" : "aprobado y sellado"}.
                    </p>
                  ) : (
                    <p className="flex items-center gap-2 font-semibold">
                      <ShieldAlert className="h-5 w-5" />
                      «{fileResult.name}» NO coincide con el documento emitido: fue
                      modificado o corresponde a otro informe.
                    </p>
                  )}
                </div>
              )}
              <div className="mt-4 space-y-1 break-all font-mono text-[11px] text-gray-500">
                <div>SHA-256 sellado: {data.sealedPdfHash}</div>
                {data.signedPdfHash && <div>SHA-256 firmado: {data.signedPdfHash}</div>}
              </div>
              {data.signedAt && (
                <p className="mt-3 text-xs text-gray-500">
                  La validez jurídica de la firma electrónica puede comprobarse,
                  además, con FirmaEC u otro validador de firmas acreditado.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-gray-500">{label}</dt>
      <dd className="mt-1 font-medium text-gray-900">{value}</dd>
    </div>
  );
}
