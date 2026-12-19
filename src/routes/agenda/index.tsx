import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { z } from "zod";
import { zodValidator } from "@tanstack/zod-adapter";
import {
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  MapPin,
  Phone,
  Repeat,
  User,
  UserX,
  XCircle,
} from "lucide-react";
import { DashboardLayout } from "~/components/DashboardLayout";
import { AppointmentModal, type EditableAppointment } from "~/components/AppointmentModal";
import { useAuthStore } from "~/stores/auth-store";
import { useTRPC, useTRPCClient } from "~/trpc/react";

const searchSchema = z.object({
  /** Abre el alta con este inmueble preseleccionado. */
  schedule: z.number().optional(),
});

export const Route = createFileRoute("/agenda/")({
  component: AgendaPage,
  validateSearch: zodValidator(searchSchema),
});

const STATUS: Record<string, { label: string; cls: string }> = {
  SCHEDULED: { label: "Programada", cls: "bg-blue-100 text-blue-800" },
  COMPLETED: { label: "Realizada", cls: "bg-green-100 text-green-800" },
  CANCELLED: { label: "Cancelada", cls: "bg-gray-100 text-gray-600" },
  NO_SHOW: { label: "No se pudo realizar", cls: "bg-amber-100 text-amber-800" },
};

/** Lunes 00:00 (hora local) de la semana que contiene `d`. */
function startOfWeek(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const day = (x.getDay() + 6) % 7; // 0 = lunes
  x.setDate(x.getDate() - day);
  return x;
}

const capitalizeFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function AgendaPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const { isAuthenticated, user } = useAuthStore();
  const isReviewer = user?.role === "ADMIN" || user?.role === "SUPERVISOR";
  const trpc = useTRPC();
  const client = useTRPCClient();

  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [appraiserId, setAppraiserId] = useState<number | undefined>(undefined);
  const [modal, setModal] = useState<
    { mode: "create"; propertyId?: number } | { mode: "edit"; appointment: EditableAppointment } | null
  >(search.schedule ? { mode: "create", propertyId: search.schedule } : null);

  useEffect(() => {
    if (!isAuthenticated()) void navigate({ to: "/login" });
  }, [navigate, isAuthenticated]);

  const weekEnd = useMemo(() => {
    const e = new Date(weekStart);
    e.setDate(e.getDate() + 7);
    return e;
  }, [weekStart]);

  const listQuery = useQuery(
    trpc.listAppointments.queryOptions({ from: weekStart, to: weekEnd, appraiserId }),
  );
  const appraisersQuery = useQuery({
    ...trpc.listAssignableAppraisers.queryOptions(),
    enabled: isReviewer,
  });

  const update = useMutation(
    trpc.updateAppointment.mutationOptions({
      onSuccess: () => {
        toast.success("Cita actualizada");
        void listQuery.refetch();
      },
      onError: (e) => toast.error(e.message),
    }),
  );

  const setStatus = (id: number, status: "COMPLETED" | "CANCELLED" | "NO_SHOW") => {
    const msg =
      status === "CANCELLED" ? "¿Cancelar esta inspección?" : status === "NO_SHOW" ? "¿Marcar que no se pudo realizar?" : null;
    if (msg && !window.confirm(msg)) return;
    update.mutate({ appointmentId: id, status });
  };

  const downloadIcs = async (id: number) => {
    try {
      const { fileName, content } = await client.getAppointmentIcs.query({ appointmentId: id });
      const url = URL.createObjectURL(new Blob([content], { type: "text/calendar" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo descargar");
    }
  };

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
  const items = listQuery.data ?? [];
  const today = new Date();
  const scheduledCount = items.filter((a) => a.status === "SCHEDULED").length;
  const shiftWeek = (n: number) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + 7 * n);
    setWeekStart(d);
  };

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-6xl p-6">
        <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-3xl font-bold text-gray-900">
              <CalendarDays className="h-8 w-8 text-blue-600" /> Agenda de inspecciones
            </h1>
            <p className="mt-1 text-gray-600">
              {scheduledCount} inspección{scheduledCount === 1 ? "" : "es"} programada
              {scheduledCount === 1 ? "" : "s"} esta semana
            </p>
          </div>
          <button
            onClick={() => setModal({ mode: "create" })}
            className="flex items-center gap-2 self-start rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-blue-700"
          >
            <CalendarPlus className="h-5 w-5" /> Nueva inspección
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <button onClick={() => shiftWeek(-1)} className="rounded-lg border border-gray-300 p-2 hover:bg-gray-50" aria-label="Semana anterior">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button onClick={() => setWeekStart(startOfWeek(new Date()))} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50">
            Hoy
          </button>
          <button onClick={() => shiftWeek(1)} className="rounded-lg border border-gray-300 p-2 hover:bg-gray-50" aria-label="Semana siguiente">
            <ChevronRight className="h-5 w-5" />
          </button>
          <span className="font-semibold text-gray-800">
            {days[0]!.toLocaleDateString("es-EC", { day: "numeric", month: "long" })} –{" "}
            {days[6]!.toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric" })}
          </span>
          {isReviewer && (
            <select
              aria-label="Filtrar por perito"
              className="ml-auto rounded-lg border border-gray-300 px-3 py-2 text-sm"
              value={appraiserId ?? ""}
              onChange={(e) => setAppraiserId(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">Todos los peritos</option>
              {appraisersQuery.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="space-y-4">
          {days.map((day) => {
            const dayItems = items.filter((a) => sameDay(new Date(a.scheduledAt), day));
            const isToday = sameDay(day, today);
            return (
              <div key={day.toISOString()} className={`rounded-xl border bg-white shadow-sm ${isToday ? "border-blue-400" : "border-gray-200"}`}>
                <div className={`flex items-center justify-between border-b px-5 py-3 ${isToday ? "bg-blue-50" : "bg-gray-50"}`}>
                  <span className="font-semibold text-gray-800">
                    {capitalizeFirst(day.toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" }))}
                    {isToday && <span className="ml-2 text-xs font-bold uppercase text-blue-600">Hoy</span>}
                  </span>
                  <span className="text-xs text-gray-500">{dayItems.length || "Sin"} cita{dayItems.length === 1 ? "" : "s"}</span>
                </div>
                {dayItems.length > 0 && (
                  <ul className="divide-y divide-gray-100">
                    {dayItems.map((a) => {
                      const start = new Date(a.scheduledAt);
                      const end = new Date(start.getTime() + a.durationMinutes * 60000);
                      const st = STATUS[a.status] ?? STATUS.SCHEDULED!;
                      const hhmm = (d: Date) => d.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" });
                      return (
                        <li key={a.id} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between">
                          <div className="flex gap-4">
                            <div className="w-44 shrink-0 whitespace-nowrap text-sm font-semibold text-gray-900">
                              <Clock className="mr-1 inline h-4 w-4 text-gray-400" />
                              {hhmm(start)}–{hhmm(end)}
                            </div>
                            <div className="text-sm">
                              <Link
                                to="/properties/$propertyId"
                                params={{ propertyId: String(a.property.id) }}
                                className="font-semibold text-blue-700 hover:underline"
                              >
                                <MapPin className="mr-1 inline h-4 w-4" />
                                {a.property.address}, {a.property.city}
                              </Link>
                              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-gray-600">
                                <span>
                                  <User className="mr-1 inline h-3.5 w-3.5" />
                                  {a.appraiser.name}
                                </span>
                                {a.contactName && <span>Contacto: {a.contactName}</span>}
                                {a.contactPhone && (
                                  <span>
                                    <Phone className="mr-1 inline h-3.5 w-3.5" />
                                    {a.contactPhone}
                                  </span>
                                )}
                              </div>
                              {a.notes && <p className="mt-1 text-gray-500">{a.notes}</p>}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${st.cls}`}>{st.label}</span>
                            {a.status === "SCHEDULED" && (
                              <>
                                <button
                                  title="Marcar como realizada"
                                  onClick={() => setStatus(a.id, "COMPLETED")}
                                  className="rounded-lg p-2 text-green-700 hover:bg-green-50"
                                >
                                  <CheckCircle2 className="h-5 w-5" />
                                </button>
                                <button
                                  title="Reprogramar"
                                  onClick={() => setModal({ mode: "edit", appointment: a })}
                                  className="rounded-lg p-2 text-blue-700 hover:bg-blue-50"
                                >
                                  <Repeat className="h-5 w-5" />
                                </button>
                                <button
                                  title="No se pudo realizar"
                                  onClick={() => setStatus(a.id, "NO_SHOW")}
                                  className="rounded-lg p-2 text-amber-700 hover:bg-amber-50"
                                >
                                  <UserX className="h-5 w-5" />
                                </button>
                                <button
                                  title="Cancelar"
                                  onClick={() => setStatus(a.id, "CANCELLED")}
                                  className="rounded-lg p-2 text-red-700 hover:bg-red-50"
                                >
                                  <XCircle className="h-5 w-5" />
                                </button>
                              </>
                            )}
                            <button
                              title="Añadir a mi calendario (.ics)"
                              onClick={() => void downloadIcs(a.id)}
                              className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"
                            >
                              <Download className="h-5 w-5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {modal && (
        <AppointmentModal
          propertyId={modal.mode === "create" ? modal.propertyId : undefined}
          appointment={modal.mode === "edit" ? modal.appointment : undefined}
          onClose={() => {
            setModal(null);
            if (search.schedule) void navigate({ to: "/agenda", search: {} });
          }}
          onSaved={() => void listQuery.refetch()}
        />
      )}
    </DashboardLayout>
  );
}
