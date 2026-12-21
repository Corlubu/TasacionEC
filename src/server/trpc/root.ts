import { createCallerFactory, createTRPCRouter } from "~/server/trpc/main";
import * as auth from "./procedures/auth";
import * as reportTemplates from "./procedures/reportTemplates";
import * as verification from "./procedures/verification";
import * as properties from "./procedures/properties";
import * as photos from "./procedures/photos";
import * as reports from "./procedures/reports";
import * as searchProcedures from "./procedures/searchPropertiesNearLocation";
import * as pdf from "./procedures/pdf";
import * as valuationRequests from "./procedures/valuationRequests";
import * as additionalWorks from "./procedures/additionalWorks";
import * as users from "./procedures/users";
import * as comparables from "./procedures/comparables";
import * as valuationParams from "./procedures/valuationParams";
import * as supervision from "./procedures/supervision";
import * as appointments from "./procedures/appointments";
import * as exportsProcedures from "./procedures/exports";

export const appRouter = createTRPCRouter({
  // Authentication
  signup: auth.signup,
  login: auth.login,
  getCurrentUser: auth.getCurrentUser,
  logout: auth.logout,
  getMyProfile: auth.getMyProfile,
  updateMyProfile: auth.updateMyProfile,

  // Plantillas de informe
  listReportTemplates: reportTemplates.listReportTemplates,
  createReportTemplate: reportTemplates.createReportTemplate,
  updateReportTemplate: reportTemplates.updateReportTemplate,

  // Verificación pública de informes aprobados
  verifyReport: verification.verifyReport,

  // Properties
  createProperty: properties.createProperty,
  updateProperty: properties.updateProperty,
  deleteProperty: properties.deleteProperty,
  getProperties: properties.getProperties,
  getProperty: properties.getProperty,
  getPropertyStats: properties.getPropertyStats,
  importProperties: properties.importProperties,
  searchPropertiesNearLocation: searchProcedures.searchPropertiesNearLocation,

  // Valuation Requests
  createValuationRequest: valuationRequests.createValuationRequest,
  getValuationRequest: valuationRequests.getValuationRequest,
  updateValuationRequest: valuationRequests.updateValuationRequest,
  deleteValuationRequest: valuationRequests.deleteValuationRequest,

  // Additional Works
  createAdditionalWork: additionalWorks.createAdditionalWork,
  getAdditionalWorks: additionalWorks.getAdditionalWorks,
  getAdditionalWork: additionalWorks.getAdditionalWork,
  updateAdditionalWork: additionalWorks.updateAdditionalWork,
  deleteAdditionalWork: additionalWorks.deleteAdditionalWork,

  // Comparables (homologación)
  getComparables: comparables.getComparables,
  createComparable: comparables.createComparable,
  updateComparable: comparables.updateComparable,
  setComparableIncluded: comparables.setComparableIncluded,
  deleteComparable: comparables.deleteComparable,

  // Tablas paramétricas y datos de valoración
  listValuationTables: valuationParams.listValuationTables,
  createConstructionRate: valuationParams.createConstructionRate,
  retireConstructionRate: valuationParams.retireConstructionRate,
  createLandZone: valuationParams.createLandZone,
  retireLandZone: valuationParams.retireLandZone,
  getValuationInputs: valuationParams.getValuationInputs,
  previewValuation: valuationParams.previewValuation,

  // Photos
  generateUploadUrl: photos.generateUploadUrl,
  generateBatchUploadUrls: photos.generateBatchUploadUrls,
  confirmPhotoUpload: photos.confirmPhotoUpload,
  getPropertyPhotos: photos.getPropertyPhotos,
  deletePropertyPhoto: photos.deletePropertyPhoto,

  // Reports
  generateReport: reports.generateReport,
  getReport: reports.getReport,
  getReports: reports.getReports,
  updateReportStatus: reports.updateReportStatus,
  getPendingReviews: reports.getPendingReviews,
  requestSignedPdfUpload: reports.requestSignedPdfUpload,
  confirmSignedPdf: reports.confirmSignedPdf,
  getReportVersions: reports.getReportVersions,
  updateReportTexts: reports.updateReportTexts,
  // Supervisión (SLA) y exportación
  getReviewMetrics: supervision.getReviewMetrics,
  exportReportsXlsx: exportsProcedures.exportReportsXlsx,
  // Agenda de inspecciones
  createAppointment: appointments.createAppointment,
  listAppointments: appointments.listAppointments,
  updateAppointment: appointments.updateAppointment,
  getAppointmentIcs: appointments.getAppointmentIcs,
  listAssignableAppraisers: appointments.listAssignableAppraisers,

  // PDF Generation
  generatePDF: pdf.generatePDF,
  getReportDocumentUrl: pdf.getReportDocumentUrl,

  // Users (Panel de Administración)
  getUsers: users.getUsers,
  updateUserRole: users.updateUserRole,
  createUser: users.createUser,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
