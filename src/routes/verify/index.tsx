import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Building2, Search } from "lucide-react";

export const Route = createFileRoute("/verify/")({
  component: VerifyLandingPage,
});

function VerifyLandingPage() {
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = code.trim().toUpperCase();
    if (clean) void navigate({ to: "/verify/$code", params: { code: clean } });
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <form onSubmit={submit} className="w-full max-w-md rounded-xl bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="rounded-lg bg-blue-600 p-2">
            <Building2 className="h-6 w-6 text-white" />
          </div>
          <h1 className="text-xl font-bold text-gray-900">Verificar un informe</h1>
        </div>
        <label className="block text-sm text-gray-600">
          Código de verificación impreso en el informe
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ABCD-EFGH-JKMN"
            className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono uppercase tracking-wider"
          />
        </label>
        <button className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700">
          <Search className="h-4 w-4" /> Verificar
        </button>
      </form>
    </div>
  );
}
