import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { CalendarPlus, Loader2, X } from "lucide-react";
import { useTRPC } from "~/trpc/react";
import { useAuthStore } from "~/stores/auth-store";

/** Fecha local en formato de <input type="datetime-local">. */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export type EditableAppointment = {
  id: number;
  propertyId: number;
  appraiserId: number;
  scheduledAt: Date | string;
  durationMinutes: number;
  contactName: string | null;
  contactPhone: string | null;
  notes: string | null;
};

/** Alta o reprogramación de una inspección. */
export function AppointmentModal({
  propertyId,
  appointment,
  onClose,
  onSaved,
}: {
  /** Inmueble preseleccionado (desde su ficha). */
  propertyId?: number;
  /** Cita existente: el modal la reprograma. */
  appointment?: EditableAppointment;
  onClose: () => void;
  onSaved: () => void;
}) {
  const trpc = useTRPC();
  const { user } = useAuthStore();
  const isReviewer = user?.role === "ADMIN" || user?.role === "SUPERVISOR";

  const defaultStart = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d;
  })();
  const [form, setForm] = useState({
    propertyId: appointment?.propertyId ?? propertyId ?? 0,
    appraiserId: appointment?.appraiserId ?? 0,
    scheduledAt: toLocalInput(appointment ? new Date(appointment.scheduledAt) : defaultStart),
    durationMinutes: appointment?.durationMinutes ?? 60,
    contactName: appointment?.contactName ?? "",
    contactPhone: appointment?.contactPhone ?? "",
    notes: appointment?.notes ?? "",
  });

  const propertiesQuery = useQuery({
    ...trpc.getProperties.queryOptions({ limit: 100, offset: 0 }),
    enabled: !propertyId && !appointment,
  });
  const appraisersQuery = useQuery({
    ...trpc.listAssignableAppraisers.queryOptions(),
    enabled: isReviewer,
  });

  const opts = {
    onSuccess: () => {
      toast.success(appointment ? "Inspección reprogramada" : "Inspección agendada");
      onSaved();
      onClose();
    },
    onError: (e: { message: string }) => toast.error(e.message),
  };
  const create = useMutation(trpc.createAppointment.mutationOptions(opts));
  const update = useMutation(trpc.updateAppointment.mutationOptions(opts));
  const pending = create.isPending || update.isPending;

  const submit = () => {
    if (!form.propertyId) {
      toast.error("Selecciona el inmueble.");
      return;
    }
    const scheduledAt = new Date(form.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) {
      toast.error("Indica la fecha y hora.");
      return;
    }
    const common = {
      scheduledAt,
      durationMinutes: form.durationMinutes,
      contactName: form.contactName || null,
      contactPhone: form.contactPhone || null,
      notes: form.notes || null,
      ...(isReviewer && form.appraiserId ? { appraiserId: form.appraiserId } : {}),
    };
    if (appointment) update.mutate({ appointmentId: appointment.id, ...common });
    else create.mutate({ propertyId: form.propertyId, ...common });
  };

  const field =
    "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-transparent focus:ring-2 focus:ring-blue-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div role="dialog" aria-label="Inspección" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-xl font-bold text-gray-900">
            <CalendarPlus className="h-5 w-5 text-blue-600" />
            {appointment ? "Reprogramar inspección" : "Agendar inspección"}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Cerrar">
            <X className="h-6 w-6" />
          </button>
        </div>

        <div className="space-y-3">
          {!propertyId && !appointment && (
            <label className="block text-sm">
              <span className="text-gray-700">Inmueble *</span>
              <select
                aria-label="Inmueble"
                className={field}
                value={form.propertyId}
                onChange={(e) => setForm({ ...form, propertyId: Number(e.target.value) })}
              >
                <option value={0}>Seleccionar...</option>
                {propertiesQuery.data?.properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.address}, {p.city}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="text-gray-700">Fecha y hora *</span>
              <input
                type="datetime-local"
                aria-label="Fecha y hora"
                className={field}
                value={form.scheduledAt}
                onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })}
              />
            </label>
            <label className="block text-sm">
              <span className="text-gray-700">Duración</span>
              <select
                aria-label="Duración"
                className={field}
                value={form.durationMinutes}
                onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}
              >
                {[30, 45, 60, 90, 120, 180, 240].map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? `${m} min` : `${m / 60} h`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {isReviewer && (
            <label className="block text-sm">
              <span className="text-gray-700">Perito asignado</span>
              <select
                aria-label="Perito asignado"
                className={field}
                value={form.appraiserId}
                onChange={(e) => setForm({ ...form, appraiserId: Number(e.target.value) })}
              >
                <option value={0}>{appointment ? "Sin cambio" : "Autor de la propiedad"}</option>
                {appraisersQuery.data?.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="text-gray-700">Persona de contacto</span>
              <input
                className={field}
                aria-label="Persona de contacto"
                value={form.contactName}
                onChange={(e) => setForm({ ...form, contactName: e.target.value })}
              />
            </label>
            <label className="block text-sm">
              <span className="text-gray-700">Teléfono</span>
              <input
                className={field}
                aria-label="Teléfono"
                value={form.contactPhone}
                onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
              />
            </label>
          </div>
          <label className="block text-sm">
            <span className="text-gray-700">Notas (acceso, documentos a revisar...)</span>
            <textarea
              rows={3}
              className={field}
              aria-label="Notas"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 font-semibold text-gray-700 hover:bg-gray-50">
            Cancelar
          </button>
          <button
            onClick={submit}
            disabled={pending}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {appointment ? "Guardar cambios" : "Agendar"}
          </button>
        </div>
      </div>
    </div>
  );
}
