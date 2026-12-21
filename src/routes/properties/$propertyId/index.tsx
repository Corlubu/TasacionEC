import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { DashboardLayout } from "~/components/DashboardLayout";
import { useAuthStore } from "~/stores/auth-store";
import { useTRPC } from "~/trpc/react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  CalendarPlus,
  Home,
  MapPin,
  FileText,
  Sparkles,
  Loader2,
  Edit,
  X,
  Download,
  CheckCircle,
  Eye,
  Send, // Ícono para Enviar a Revisión
  CheckCircle2, // Ícono para Aprobar
  XCircle, // Ícono para Rechazar
  MessageSquare, // Ícono para el Modal de comentarios
  AlertTriangle, // Ícono para alerta de rechazo
  BarChart3,
} from "lucide-react";
import { useEffect, useState, useMemo } from "react";
import toast from "react-hot-toast";
import { PhotoGallery } from "~/components/PhotoGallery";
import { PropertyForm, type PropertyFormData } from "~/components/PropertyForm";
import { ComparablesManager } from "~/components/ComparablesManager";
import { GenerateReportModal } from "~/components/GenerateReportModal";
import { ReportDocumentPanel } from "~/components/ReportDocumentPanel";
import { ReportTextsEditor } from "~/components/ReportTextsEditor";
import { SubmitForReviewModal } from "~/components/SubmitForReviewModal";

export const Route = createFileRoute("/properties/$propertyId/")({
  component: PropertyDetailPage,
});

function PropertyDetailPage() {
  const { propertyId } = Route.useParams();
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuthStore();
  const trpc = useTRPC();
  const [activeTab, setActiveTab] = useState<
    "details" | "photos" | "comparables" | "report"
  >("details");
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [showForm, setShowForm] = useState(false);

  // Estados para la ventana de rechazo
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [rejectComment, setRejectComment] = useState("");

  useEffect(() => {
    if (!isAuthenticated()) {
      void navigate({ to: "/login" });
    }
  }, [navigate]);

  const propertyQuery = useQuery(
    trpc.getProperty.queryOptions({
      propertyId: parseInt(propertyId),
    }),
  );

  const updatePropertyMutation = useMutation(
    trpc.updateProperty.mutationOptions({
      onSuccess: () => {
        toast.success("Propiedad actualizada exitosamente");
        void propertyQuery.refetch();
        setShowForm(false);
      },
      onError: (error) => {
        toast.error(error.message || "Error al actualizar la propiedad");
      },
    }),
  );

  // MUTACIÓN: Actualizar estado del reporte (Flujo de Aprobación)
  const updateReportStatusMutation = useMutation(
    trpc.updateReportStatus.mutationOptions({
      onSuccess: () => {
        toast.success("Estado del reporte actualizado");
        void propertyQuery.refetch();
        setShowRejectModal(false);
        setShowSubmitModal(false);
        setRejectComment("");
      },
      onError: (error) => {
        toast.error(error.message || "Error al actualizar el reporte");
      },
    }),
  );

  const property = propertyQuery.data;
  const report = property?.valuationReports?.[0];
  // Segregación de funciones: el autor envía a revisión; un supervisor o
  // administrador distinto del autor aprueba o rechaza (el servidor también
  // lo valida).
  const isReportAuthor = !!report && report.userId === user?.id;
  const canReview =
    !!report &&
    !isReportAuthor &&
    (user?.role === "ADMIN" || user?.role === "SUPERVISOR");

  const handleGenerateReport = () => {
    if (!property) return;
    setShowGenerateModal(true);
  };

  const handleUpdateProperty = (data: PropertyFormData) => {
    if (!property) return;
    updatePropertyMutation.mutate({
      propertyId: property.id,
      ...data,
      inspectionDate: data.inspectionDate ? new Date(data.inspectionDate) : undefined,
    });
  };

  const handleCompleteProperty = () => {
    if (!property) return;
    if (
      window.confirm(
        "¿Estás seguro de marcar este avalúo como FINALIZADO? Ya no podrás editar los datos ni regenerar el reporte.",
      )
    ) {
      updatePropertyMutation.mutate({
        propertyId: property.id,
        status: "COMPLETED",
      });
    }
  };

  // FUNCIONES DEL FLUJO DE APROBACIÓN
  const handleSendToReview = () => {
    if (!report) return;
    setShowSubmitModal(true);
  };

  const submitForReview = (declarations: { textsReviewed: boolean; independence: boolean }) => {
    if (!report) return;
    updateReportStatusMutation.mutate({
      reportId: report.id,
      status: "PENDING_APPROVAL",
      rejectionReason: null,
      declarations,
    });
  };

  const handleApproveReport = () => {
    if (!report) return;
    if (
      window.confirm(
        "¿Aprobar este informe? Se emitirá el PDF definitivo con código de verificación y ya no podrá modificarse; las correcciones posteriores requerirán una nueva versión.",
      )
    ) {
      updateReportStatusMutation.mutate({
        reportId: report.id,
        status: "APPROVED",
      });
    }
  };

  const handleRejectReport = () => {
    if (!report) return;
    if (!rejectComment.trim()) {
      toast.error("Por favor, ingresa una razón para el rechazo.");
      return;
    }
    updateReportStatusMutation.mutate({
      reportId: report.id,
      status: "REJECTED",
      rejectionReason: rejectComment,
    });
  };

  const initialFormValues = useMemo(() => {
    if (!property) return undefined;

    const baseValues = Object.fromEntries(
      Object.entries(property).map(([key, value]) => {
        if (value === null) return [key, undefined];
        if (key === "inspectionDate" && value) {
          const dateString =
            typeof value === "string" ? value : (value as Date).toISOString();
          return [key, dateString.split("T")[0]];
        }
        return [key, value];
      }),
    );

    const requestValues = property.valuationRequest
      ? Object.fromEntries(
          Object.entries(property.valuationRequest).map(([key, value]) => {
            if (value === null) return [key, undefined];
            if (key === "requiredDate" && value) {
              const dateString =
                typeof value === "string"
                  ? value
                  : (value as Date).toISOString();
              return [key, dateString.split("T")[0]];
            }
            return [key, value];
          }),
        )
      : {};

    return {
      ...baseValues,
      ...requestValues,
    };
  }, [property]);

  if (propertyQuery.isLoading) {
    return (
      <DashboardLayout>
        <div className="flex min-h-screen items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        </div>
      </DashboardLayout>
    );
  }

  if (!property) {
    return (
      <DashboardLayout>
        <div className="p-6 text-center lg:p-8">
          <h1 className="text-2xl font-bold text-gray-900">
            Propiedad no encontrada
          </h1>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="p-6 lg:p-8">
        {/* Header */}
        <div className="mb-8">
          <button
            onClick={() => void navigate({ to: "/properties" })}
            className="mb-4 inline-flex items-center font-semibold text-blue-600 hover:text-blue-700"
          >
            ← Volver a Propiedades
          </button>
          <div className="flex items-start justify-between">
            <div>
              <h1 className="mb-2 text-3xl font-bold text-gray-900">
                {property.address}
              </h1>
              <div className="flex items-center text-gray-600">
                <MapPin className="mr-2 h-5 w-5" />
                <span>
                  {property.city}, {property.state}
                </span>
              </div>
              {property.status === "COMPLETED" && (
                <span className="mt-2 inline-block rounded-full bg-green-100 px-3 py-1 text-sm font-semibold text-green-800">
                  Avalúo Finalizado
                </span>
              )}
            </div>
            <div className="flex items-center space-x-3">
              {!showForm && (
                <button
                  onClick={() =>
                    void navigate({ to: "/agenda", search: { schedule: property.id } })
                  }
                  className="flex items-center space-x-2 rounded-lg border-2 border-gray-300 bg-white px-4 py-3 font-semibold text-gray-700 transition-all hover:bg-gray-50"
                  title="Agendar inspección"
                >
                  <CalendarPlus className="h-5 w-5" />
                  <span>Agendar inspección</span>
                </button>
              )}
              {!showForm && (
                <button
                  onClick={() => {
                    setActiveTab("details");
                    setShowForm(true);
                  }}
                  className={`flex items-center space-x-2 rounded-lg border-2 px-5 py-3 font-semibold transition-all ${
                    property.status === "DRAFT"
                      ? "border-blue-600 bg-white text-blue-600 hover:bg-blue-50"
                      : "border-gray-600 bg-white text-gray-700 hover:bg-gray-50"
                  }`}
                >
                  {property.status === "DRAFT" ? (
                    <>
                      <Edit className="h-5 w-5" />
                      <span>Editar Propiedad</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-5 w-5" />
                      <span>Ver Datos</span>
                    </>
                  )}
                </button>
              )}

              {report &&
                isReportAuthor &&
                ["APPROVED", "REJECTED", "DRAFT"].includes(report.status) &&
                !showForm && (
                <button
                  onClick={handleGenerateReport}
                  className="flex items-center space-x-2 rounded-lg border-2 border-purple-600 px-6 py-3 font-semibold text-purple-700 transition-all hover:bg-purple-50"
                >
                  <Sparkles className="h-5 w-5" />
                  <span>
                    {report?.status === "APPROVED"
                      ? "Nueva revisión del informe"
                      : "Generar nueva versión"}
                  </span>
                </button>
              )}

              {!report && property.status === "DRAFT" && !showForm && (
                <button
                  onClick={handleGenerateReport}
                  className="flex transform items-center space-x-2 rounded-lg bg-gradient-to-r from-purple-600 to-pink-600 px-6 py-3 font-semibold text-white transition-all hover:scale-105 hover:from-purple-700 hover:to-pink-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <>
                      <Sparkles className="h-5 w-5" />
                      <span>Generar Informe</span>
                    </>
                </button>
              )}

              {property.status === "DRAFT" && report && !showForm && (
                <button
                  onClick={handleCompleteProperty}
                  disabled={updatePropertyMutation.isPending}
                  className="flex items-center space-x-2 rounded-lg bg-gray-800 px-6 py-3 font-semibold text-white transition-all hover:bg-gray-900 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {updatePropertyMutation.isPending ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <CheckCircle className="h-5 w-5" />
                  )}
                  <span>Congelar Datos de Propiedad</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="mb-6 border-b border-gray-200">
          <nav className="flex space-x-8">
            <button
              onClick={() => {
                setActiveTab("details");
                setShowForm(false);
              }}
              className={`border-b-2 px-1 pb-4 font-semibold transition-colors ${
                activeTab === "details"
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-gray-600 hover:text-gray-900"
              }`}
            >
              Detalles de Propiedad
            </button>
            <button
              onClick={() => {
                setActiveTab("photos");
                setShowForm(false);
              }}
              className={`flex items-center space-x-2 border-b-2 px-1 pb-4 font-semibold transition-colors ${
                activeTab === "photos"
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-gray-600 hover:text-gray-900"
              }`}
            >
              <FileText className="h-4 w-4" />
              <span>Fotos ({property.photos.length})</span>
            </button>
            <button
              onClick={() => {
                setActiveTab("comparables");
                setShowForm(false);
              }}
              className={`flex items-center space-x-2 border-b-2 px-1 pb-4 font-semibold transition-colors ${
                activeTab === "comparables"
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-gray-600 hover:text-gray-900"
              }`}
            >
              <BarChart3 className="h-4 w-4" />
              <span>Comparables ({property.comparables.length})</span>
            </button>
            {report && (
              <button
                onClick={() => {
                  setActiveTab("report");
                  setShowForm(false);
                }}
                className={`flex items-center space-x-2 border-b-2 px-1 pb-4 font-semibold transition-colors ${
                  activeTab === "report"
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-gray-600 hover:text-gray-900"
                }`}
              >
                <FileText className="h-4 w-4" />
                <span>Reporte de Valoración</span>

                {report.status === "DRAFT" && (
                  <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                    Borrador
                  </span>
                )}
                {report.status === "PENDING_APPROVAL" && (
                  <span className="ml-2 rounded-full bg-yellow-100 px-2 py-0.5 text-xs text-yellow-700">
                    En Revisión
                  </span>
                )}
                {report.status === "APPROVED" && (
                  <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-700">
                    Aprobado
                  </span>
                )}
                {report.status === "REJECTED" && (
                  <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">
                    Rechazado
                  </span>
                )}
              </button>
            )}
          </nav>
        </div>

        {/* Content */}
        {showForm ? (
          <div className="rounded-xl border border-gray-200 bg-white p-8 shadow-sm">
            <div className="mb-6 flex items-center justify-between">
              <h2 className="text-2xl font-bold text-gray-900">
                {property.status === "COMPLETED"
                  ? "Datos de la Propiedad (Solo Lectura)"
                  : "Editar Propiedad"}
              </h2>
              <button
                onClick={() => setShowForm(false)}
                className="text-gray-600 hover:text-gray-900"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            <PropertyForm
              initialValues={initialFormValues}
              onSubmit={handleUpdateProperty}
              onCancel={() => setShowForm(false)}
              isSubmitting={updatePropertyMutation.isPending}
              submitLabel="Guardar Cambios"
              readOnly={property.status === "COMPLETED"}
            />
          </div>
        ) : activeTab === "details" ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Main Info */}
            <div className="space-y-6 lg:col-span-2">
              <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                <div className="flex h-64 items-center justify-center bg-gradient-to-br from-blue-500 to-purple-600">
                  {property.photos[0] ? (
                    <img
                      src={property.photos[0].url}
                      alt={property.address}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Home className="h-24 w-24 text-white opacity-50" />
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                <h2 className="mb-4 text-xl font-bold text-gray-900">
                  Información Básica
                </h2>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-sm text-gray-600">Tipo</p>
                    <p className="font-semibold text-gray-900">
                      {property.type}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-gray-600">Estado</p>
                    <p
                      className={`font-semibold ${property.status === "COMPLETED" ? "text-green-600" : "text-amber-600"}`}
                    >
                      {property.status === "COMPLETED"
                        ? "Finalizado"
                        : "Borrador"}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-gray-600">Área del Terreno</p>
                    <p className="font-semibold text-gray-900">
                      {property.landArea ? `${property.landArea} m²` : "N/A"}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-gray-600">Área Construida</p>
                    <p className="font-semibold text-gray-900">
                      {property.builtArea ? `${property.builtArea} m²` : "N/A"}
                    </p>
                  </div>
                  {property.bedrooms && (
                    <div>
                      <p className="text-sm text-gray-600">Dormitorios</p>
                      <p className="font-semibold text-gray-900">
                        {property.bedrooms}
                      </p>
                    </div>
                  )}
                  {property.bathrooms && (
                    <div>
                      <p className="text-sm text-gray-600">Baños</p>
                      <p className="font-semibold text-gray-900">
                        {property.bathrooms}
                      </p>
                    </div>
                  )}
                  {property.yearBuilt && (
                    <div>
                      <p className="text-sm text-gray-600">
                        Año de Construcción
                      </p>
                      <p className="font-semibold text-gray-900">
                        {property.yearBuilt}
                      </p>
                    </div>
                  )}
                  {property.floors && (
                    <div>
                      <p className="text-sm text-gray-600">Pisos</p>
                      <p className="font-semibold text-gray-900">
                        {property.floors}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                <h2 className="mb-4 text-xl font-bold text-gray-900">
                  Ubicación
                </h2>
                <div className="space-y-2">
                  <p className="text-gray-700">{property.address}</p>
                  <p className="text-gray-700">
                    {property.city}, {property.state}
                  </p>
                  {property.zipCode && (
                    <p className="text-gray-700">CP: {property.zipCode}</p>
                  )}
                  <div className="mt-4 rounded-lg bg-gray-50 p-3">
                    <p className="text-sm text-gray-600">Coordenadas GPS</p>
                    <p className="font-mono text-sm text-gray-900">
                      {property.latitude.toFixed(6)},{" "}
                      {property.longitude.toFixed(6)}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Sidebar */}
            <div className="space-y-6">
              <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                <h3 className="mb-4 text-lg font-bold text-gray-900">
                  Estadísticas
                </h3>
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-gray-600">Fotos</span>
                    <span className="font-semibold text-gray-900">
                      {property.photos.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-600">Comparables</span>
                    <span className="font-semibold text-gray-900">
                      {property.comparables.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-600">Reportes</span>
                    <span className="font-semibold text-gray-900">
                      {property.valuationReports.length}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : activeTab === "photos" ? (
          <PhotoGallery
            propertyId={property.id}
            propertyStatus={property.status}
            onPhotosChange={() => void propertyQuery.refetch()}
          />
        ) : activeTab === "comparables" ? (
          <ComparablesManager propertyId={property.id} />
        ) : activeTab === "report" && report ? (
          <div className="space-y-6">
            {/* Flujo de Aprobación */}
            <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between">
                {/* Información del Estado Actual */}
                <div className="mb-4 md:mb-0">
                  <h3 className="text-lg font-bold text-gray-900">
                    Flujo de Aprobación
                  </h3>
                  <div className="mt-2 flex items-center space-x-2">
                    <span className="text-gray-600">Estado actual:</span>
                    {report.status === "DRAFT" && (
                      <span className="inline-flex items-center rounded-full bg-gray-100 px-3 py-1 font-medium text-gray-800">
                        <Edit className="mr-1.5 h-4 w-4" /> Borrador
                      </span>
                    )}
                    {report.status === "PENDING_APPROVAL" && (
                      <span className="inline-flex items-center rounded-full bg-yellow-100 px-3 py-1 font-medium text-yellow-800">
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> En
                        Revisión por Supervisor
                      </span>
                    )}
                    {report.status === "APPROVED" && (
                      <span className="inline-flex items-center rounded-full bg-green-100 px-3 py-1 font-medium text-green-800">
                        <CheckCircle2 className="mr-1.5 h-4 w-4" /> Aprobado
                        Oficialmente
                      </span>
                    )}
                    {report.status === "REJECTED" && (
                      <span className="inline-flex items-center rounded-full bg-red-100 px-3 py-1 font-medium text-red-800">
                        <XCircle className="mr-1.5 h-4 w-4" /> Rechazado /
                        Requiere Cambios
                      </span>
                    )}
                  </div>
                </div>

                {/* Botones de Acción según el Estado */}
                <div className="flex items-center space-x-3">
                  {/* Para el Perito: Enviar a Revisión */}
                  {isReportAuthor &&
                    (report.status === "DRAFT" ||
                      report.status === "REJECTED") && (
                    <button
                      onClick={handleSendToReview}
                      disabled={updateReportStatusMutation.isPending}
                      className="flex items-center space-x-2 rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white transition-all hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" />
                      <span>Enviar a Revisión</span>
                    </button>
                  )}

                  {/* Para el Supervisor: Aprobar o Rechazar */}
                  {canReview && report.status === "PENDING_APPROVAL" && (
                    <>
                      <button
                        onClick={handleApproveReport}
                        disabled={updateReportStatusMutation.isPending}
                        className="flex items-center space-x-2 rounded-lg bg-green-600 px-5 py-2.5 font-semibold text-white transition-all hover:bg-green-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Aprobar Reporte</span>
                      </button>
                      <button
                        onClick={() => setShowRejectModal(true)}
                        disabled={updateReportStatusMutation.isPending}
                        className="flex items-center space-x-2 rounded-lg bg-red-600 px-5 py-2.5 font-semibold text-white transition-all hover:bg-red-700 disabled:opacity-50"
                      >
                        <XCircle className="h-4 w-4" />
                        <span>Rechazar</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Caja de Comentarios si está Rechazado */}
              {report.status === "REJECTED" && report.rejectionReason && (
                <div className="mt-6 rounded-lg border-l-4 border-red-500 bg-red-50 p-4">
                  <div className="flex items-start">
                    <AlertTriangle className="mr-3 h-5 w-5 text-red-600" />
                    <div>
                      <h4 className="font-bold text-red-800">
                        Comentarios del Supervisor para corrección:
                      </h4>
                      <p className="mt-1 text-red-700">
                        {report.rejectionReason}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <ReportTextsEditor
              report={{
                ...report,
                environmentDescription: report.environmentDescription ?? "",
                technicalDescription: report.technicalDescription ?? "",
                valueJustification: report.valueJustification ?? "",
              }}
              editable={
                isReportAuthor &&
                (report.status === "DRAFT" || report.status === "REJECTED")
              }
              onSaved={() => void propertyQuery.refetch()}
            />

            <ReportDocumentPanel
              report={report}
              propertyId={property.id}
              isAuthor={isReportAuthor}
              onChanged={() => void propertyQuery.refetch()}
            />
          </div>
        ) : null}
      </div>

      {showSubmitModal && (
        <SubmitForReviewModal
          onClose={() => setShowSubmitModal(false)}
          onSubmit={submitForReview}
          isPending={updateReportStatusMutation.isPending}
        />
      )}

      {/* Modal para Rechazar */}
      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md scale-100 transform rounded-2xl bg-white p-6 opacity-100 shadow-2xl transition-all">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-xl font-bold text-gray-900">
                Motivo del Rechazo
              </h3>
              <button
                onClick={() => setShowRejectModal(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            <p className="mb-4 text-sm text-gray-600">
              Por favor, detalla claramente qué información debe corregir el
              perito antes de volver a enviar este reporte a revisión.
            </p>

            <textarea
              className="w-full rounded-xl border border-gray-300 p-4 focus:border-red-500 focus:ring-2 focus:ring-red-200"
              rows={4}
              placeholder="Ej. Falta adjuntar la foto del medidor eléctrico..."
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
            />

            <div className="mt-6 flex justify-end space-x-3">
              <button
                onClick={() => setShowRejectModal(false)}
                className="rounded-lg px-5 py-2.5 font-medium text-gray-600 hover:bg-gray-100"
              >
                Cancelar
              </button>
              <button
                onClick={handleRejectReport}
                disabled={updateReportStatusMutation.isPending}
                className="flex items-center space-x-2 rounded-lg bg-red-600 px-5 py-2.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {updateReportStatusMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MessageSquare className="h-4 w-4" />
                )}
                <span>Enviar Comentarios</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showGenerateModal && (
        <GenerateReportModal
          propertyId={property.id}
          onClose={() => setShowGenerateModal(false)}
          onGenerated={() => {
            setShowGenerateModal(false);
            void propertyQuery.refetch();
            setActiveTab("report");
          }}
        />
      )}
    </DashboardLayout>
  );
}