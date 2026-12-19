import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Loader2, UserCog } from "lucide-react";
import { DashboardLayout } from "~/components/DashboardLayout";
import { useAuthStore } from "~/stores/auth-store";
import { useTRPC } from "~/trpc/react";

export const Route = createFileRoute("/profile/")({
  component: ProfilePage,
});

function ProfilePage() {
  const navigate = useNavigate();
  const { isAuthenticated, user, setAuth } = useAuthStore();
  const trpc = useTRPC();
  const profile = useQuery(trpc.getMyProfile.queryOptions());
  const [form, setForm] = useState({
    name: "",
    professionalTitle: "",
    professionalRegistry: "",
    identification: "",
  });

  useEffect(() => {
    if (!isAuthenticated()) void navigate({ to: "/login" });
  }, [isAuthenticated, navigate]);

  useEffect(() => {
    if (profile.data) {
      setForm({
        name: profile.data.name,
        professionalTitle: profile.data.professionalTitle ?? "",
        professionalRegistry: profile.data.professionalRegistry ?? "",
        identification: profile.data.identification ?? "",
      });
    }
  }, [profile.data]);

  const save = useMutation(
    trpc.updateMyProfile.mutationOptions({
      onSuccess: (u) => {
        toast.success("Perfil actualizado");
        if (user) setAuth({ ...user, name: u.name });
      },
      onError: (e) => toast.error(e.message || "Error"),
    }),
  );

  const field = "w-full rounded-lg border border-gray-300 px-3 py-2";

  return (
    <DashboardLayout>
      <div className="max-w-2xl p-6 lg:p-8">
        <h1 className="mb-2 flex items-center gap-2 text-3xl font-bold text-gray-900">
          <UserCog className="h-7 w-7 text-blue-600" /> Mi perfil profesional
        </h1>
        <p className="mb-6 text-gray-600">
          Estos datos aparecen en el bloque de firma de los informes que generes o
          apruebes. Los informes ya emitidos conservan los datos de su fecha.
        </p>
        {profile.isLoading ? (
          <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        ) : (
          <form
            className="space-y-4 rounded-xl border border-gray-200 bg-white p-6"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(form);
            }}
          >
            <label className="block">
              <span className="text-sm text-gray-600">Nombre completo *</span>
              <input className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block">
                <span className="text-sm text-gray-600">Título profesional</span>
                <input className={field} placeholder="Ing. Civil / Arq." value={form.professionalTitle} onChange={(e) => setForm({ ...form, professionalTitle: e.target.value })} />
              </label>
              <label className="block">
                <span className="text-sm text-gray-600">Cédula / RUC</span>
                <input className={field} value={form.identification} onChange={(e) => setForm({ ...form, identification: e.target.value })} />
              </label>
            </div>
            <label className="block">
              <span className="text-sm text-gray-600">Registro de perito calificado (SBS u otro organismo)</span>
              <input className={field} placeholder="p. ej. PA-2019-1234" value={form.professionalRegistry} onChange={(e) => setForm({ ...form, professionalRegistry: e.target.value })} />
            </label>
            <p className="text-xs text-gray-500">Correo: {profile.data?.email}</p>
            <button
              disabled={save.isPending || !form.name.trim()}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Guardar
            </button>
          </form>
        )}
      </div>
    </DashboardLayout>
  );
}
