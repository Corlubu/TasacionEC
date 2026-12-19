import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "../main";
import { db } from "~/server/db";
import {
  internalStorageOrigin,
  putObject,
  signedDownloadUrl,
  withSignedPhotoUrls,
} from "~/server/storage";
import { chromium } from "playwright";
import QRCode from "qrcode";
import { escapeDeep, escapeHtml, toParagraphs } from "~/server/utils/html";
import type { buildParametersSnapshot } from "~/server/valuation/resolve";
import { isReviewer } from "../main";
import {
  DEFAULT_TEMPLATE,
  PURPOSE_LABELS,
  fillPlaceholders,
  type TemplateSnapshot,
} from "~/server/valuation/templates";
import {
  DEFAULT_VALIDITY_MONTHS,
  INDEPENDENCE_TEXT,
  describeSeismicHazard,
} from "~/server/valuation/compliance";

/** Datos del sello de aprobación que se imprimen en el PDF definitivo. */
export type PdfSeal = {
  verificationCode: string;
  verifyUrl: string;
  approverName: string;
  approvedAt: Date;
};

/** Relaciones que necesita el generador de PDF. */
export const reportPdfInclude = {
  property: { include: { photos: true, valuationRequest: true } },
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      professionalTitle: true,
      professionalRegistry: true,
      identification: true,
    },
  },
  previousVersion: { select: { id: true, version: true } },
} as const;

async function generatePDFFromHTML(html: string): Promise<Buffer> {
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-accelerated-2d-canvas",
        "--disable-gpu",
      ],
    });

    // Sin JavaScript y con red restringida: la página solo puede cargar las
    // fuentes de Google y las fotos del almacenamiento propio.
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    const allowedOrigins = new Set([
      internalStorageOrigin,
      "https://fonts.googleapis.com",
      "https://fonts.gstatic.com",
    ]);
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith("data:")) return route.continue();
      try {
        if (allowedOrigins.has(new URL(url).origin)) return route.continue();
      } catch {
        // URL inválida: se bloquea
      }
      console.warn("PDF: recurso bloqueado", url);
      return route.abort();
    });

    await page.setContent(html, {
      waitUntil: "networkidle",
      timeout: 30000,
    });

    // 🚨 MAGIA APLICADA: Obligamos al navegador a esperar a que las fuentes web terminen de descargar
    await page.evaluate(() => document.fonts.ready);

    // Le damos 1 segundo de respiro extra para que renderice las imágenes pesadas
    await page.waitForTimeout(1000);

    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: {
        top: "20mm",
        right: "15mm",
        bottom: "20mm",
        left: "15mm",
      },
      displayHeaderFooter: false,
      preferCSSPageSize: false,
    });

    await browser.close();

    return Buffer.from(pdfBuffer);
  } catch (error) {
    if (browser) {
      await browser.close();
    }
    console.error("Error generating PDF with Playwright:", error);
    throw error;
  }
}

/** Vista tolerante del snapshot: los informes antiguos no tienen todos los campos. */
type SnapshotV2 = ReturnType<typeof buildParametersSnapshot>;
type SnapshotView = {
  marketData?: Partial<SnapshotV2["marketData"]>;
  costData?: Partial<SnapshotV2["costData"]>;
  depreciationIndices?: Partial<SnapshotV2["depreciationIndices"]>;
  rates?: Partial<SnapshotV2["rates"]>;
  warnings?: string[];
};
type SnapshotComparable = SnapshotV2["marketData"]["comparables"][number];
type AppliedRateView = NonNullable<SnapshotV2["rates"]["construction"]>;

function generateReportHTML(
  rawReport: ReportForPdf,
  rawProperty: ReportForPdf["property"],
  seal: PdfSeal | null,
  qrDataUrl: string | null,
): string {
  // Todos los textos se escapan antes de entrar a la plantilla (dirección,
  // descripciones, textos de la IA, URLs...). Antes se insertaban tal cual y un
  // campo con HTML podía hacer que el navegador del servidor cargara recursos
  // internos o archivos locales dentro del PDF.
  const report = escapeDeep(rawReport);
  const property = escapeDeep(rawProperty);
  const currentDate = seal ? seal.approvedAt : new Date();
  const reportTimestamp = currentDate.toISOString();
  const formattedDate = currentDate.toLocaleDateString("es-EC", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "America/Guayaquil",
  });

  // 🚨 MAGIA APLICADA: Diccionarios de traducción
  const translateType: Record<string, string> = {
    HOUSE: "Casa",
    APARTMENT: "Apartamento",
    COMMERCIAL: "Local Comercial",
    LAND: "Terreno",
    INDUSTRIAL: "Industrial",
  };
  const translateRegime: Record<string, string> = {
    PRIVATE: "Privada",
    PUBLIC: "Pública",
    COMMUNAL: "Comunal",
    HORIZONTAL_PROPERTY: "Propiedad Horizontal",
  };
  const translateLevel: Record<string, string> = {
    HIGH: "Alto",
    MEDIUM_HIGH: "Medio Alto",
    MEDIUM: "Medio",
    MEDIUM_LOW: "Medio Bajo",
    LOW: "Bajo",
  };
  const translateObject: Record<string, string> = {
    MARKET_VALUE: "Valor Justo de Mercado",
    LIQUIDATION_VALUE: "Valor de Liquidación",
    RESCUE_VALUE: "Valor de Rescate",
    SCRAP_VALUE: "Valor de Desecho",
  };
  const translateStatus: Record<string, string> = {
    DRAFT: "Borrador",
    PENDING_APPROVAL: "En revisión",
    REJECTED: "Rechazado",
    APPROVED: "Aprobado",
  };
  const shortDate = (d: Date | string | null | undefined) =>
    d
      ? new Date(d).toLocaleDateString("es-EC", {
          year: "numeric",
          month: "long",
          day: "numeric",
          timeZone: "America/Guayaquil",
        })
      : null;
  const seismic = describeSeismicHazard(property.necSeismicZone, property.necSoilType);
  const validityMonths =
    (report.templateSnapshot as { validityMonths?: number } | null)?.validityMonths ??
    DEFAULT_VALIDITY_MONTHS;
  const validityText = report.validUntil
    ? `Este avalúo tiene una vigencia de ${validityMonths} meses desde su aprobación: es válido hasta el <strong>${shortDate(report.validUntil)}</strong>. Pasada esa fecha, o si cambian de forma relevante las condiciones del inmueble o del mercado, debe actualizarse.`
    : `Este avalúo tendrá una vigencia de ${validityMonths} meses contados desde la fecha de su aprobación.`;
  const hasRegistryData =
    property.registryCertificateNumber ||
    property.registryCertificateDate ||
    property.registryOffice ||
    property.liensDetails ||
    property.registrationNumber ||
    property.hasLiens ||
    property.hasEncumbrances;
  const translateDepMethod: Record<string, string> = {
    "Ross-Heidecke": "Ross-Heidecke",
    Lineal: "Línea recta",
  };


  const label = (map: Record<string, string>, v: string | null | undefined) =>
    v ? (map[v] ?? v) : "N/A";
  const tipoPropiedad = label(translateType, property.type);
  const regimen = label(translateRegime, property.propertyRegime);
  const nivelSocio = label(translateLevel, property.socioeconomicLevel);
  const objetoAvaluo = label(translateObject, report.valuationObject);
  const estadoReporte = label(translateStatus, report.status);
  const metodoDep = label(translateDepMethod, report.depreciationMethod);

  // Datos del cálculo (versión 2 del motor). Los informes anteriores no los
  // tienen y las secciones correspondientes se omiten.
  const snap = (report.parametersSnapshot ?? {}) as SnapshotView;
  const money = (n: number | null | undefined) =>
    n === null || n === undefined ? "—" : `$${Math.round(n).toLocaleString("es-EC")}`;
  const money2 = (n: number | null | undefined) =>
    n === null || n === undefined
      ? "—"
      : `$${n.toLocaleString("es-EC", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const weightLabel = (w: number | null | undefined) =>
    w === null || w === undefined ? "" : `<div style="font-size: 9pt; color: #1e40af; margin-top: 4px;">Ponderación: ${w} %</div>`;
  const marketData = snap.marketData ?? {};
  const snapComparables: SnapshotComparable[] = Array.isArray(marketData.comparables) ? marketData.comparables : [];
  const replacementCostNew =
    snap.costData?.replacementCostNew ??
    (report.constructionCost ?? 0) + (report.depreciationAmount ?? 0);
  const rateRow = (label: string, r: AppliedRateView | null | undefined) =>
    r
      ? `<tr><td>${label}</td><td>${money2(r.valuePerM2)}/m² — ${r.label}. Fuente: ${r.source}</td></tr>`
      : "";
  const calcWarnings: string[] = Array.isArray(snap.warnings) ? snap.warnings : [];

  // Campos de la fase de versiones/plantillas, con tipo explícito (el resto
  // de la plantilla HTML trabaja sobre datos sin tipar).
  const meta = report as {
    version: number;
    revisionReason: string | null;
    templateSnapshot: unknown;
    previousVersion: { id: number; version: number } | null;
    user?: {
      name: string;
      professionalTitle: string | null;
      professionalRegistry: string | null;
      identification: string | null;
    };
  };

  // Plantilla institucional (copia guardada al generar el informe).
  const tpl: Omit<TemplateSnapshot, "templateId"> =
    meta.templateSnapshot && typeof meta.templateSnapshot === "object"
      ? (meta.templateSnapshot as TemplateSnapshot)
      : DEFAULT_TEMPLATE;
  const purposeKey = (rawProperty as { valuationRequest?: { purpose?: string } | null })
    .valuationRequest?.purpose;
  const proposito = escapeHtml(
    (purposeKey && PURPOSE_LABELS[purposeKey]) || "el propósito indicado por el cliente",
  );
  const fill = (t: string) =>
    fillPlaceholders(t, { proposito, institucion: tpl.institution });
  const author = meta.user;
  const authorLine = [author?.professionalTitle, author?.name].filter(Boolean).join(" ");
  const versionLine =
    meta.version > 1
      ? `Versión ${meta.version}${meta.previousVersion ? ` — reemplaza al informe N.º ${meta.previousVersion.id} (versión ${meta.previousVersion.version})` : ""}`
      : "Versión 1";
  // El sello se arma aparte: el código y la URL se escapan aquí y el QR es una
  // imagen generada por el servidor (data URL), no un dato de usuario.
  const sealCode = seal ? escapeHtml(seal.verificationCode) : "";
  const sealUrl = seal ? escapeHtml(seal.verifyUrl) : "";
  const sealApprover = seal ? escapeHtml(seal.approverName) : "";

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="document-hash" content="${report.documentHash}">
  <meta name="generation-timestamp" content="${reportTimestamp}">
  <title>Reporte de Valoración - ${property.address}</title>

  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">

  <style>
    @page {
      size: A4;
      margin: 20mm 15mm;
    }

    * {
      box-sizing: border-box;
    }

    body {
      /* Usamos la fuente inyectada Inter como principal */
      font-family: 'Inter', 'Helvetica', 'Arial', sans-serif;
      margin: 0;
      padding: 20px;
      line-height: 1.6;
      color: #1a1a1a;
      font-size: 11pt;
      background: white;
    }

    h1 {
      color: #1e3a8a;
      text-align: center;
      font-size: 22pt;
      margin-bottom: 8px;
      font-weight: 700;
      letter-spacing: -0.5px;
    }

    h2 {
      color: #1e3a8a;
      border-bottom: 3px solid #3b82f6;
      padding-bottom: 8px;
      margin-top: 25px;
      margin-bottom: 15px;
      font-size: 16pt;
      font-weight: 600;
    }

    h3 {
      color: #1e40af;
      font-size: 13pt;
      margin-top: 18px;
      margin-bottom: 10px;
      font-weight: 600;
    }

    h4 {
      color: #1e40af;
      font-size: 11pt;
      margin-top: 15px;
      margin-bottom: 8px;
      font-weight: 600;
    }

    .header {
      text-align: center;
      margin-bottom: 35px;
      border-bottom: 4px solid #3b82f6;
      padding-bottom: 20px;
      background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%);
      padding: 25px;
      margin: -20px -20px 35px -20px;
    }

    .header .subtitle {
      font-size: 10pt;
      color: #475569;
      margin-top: 6px;
      font-weight: 500;
    }

    .header .logo {
      font-size: 28pt;
      font-weight: 800;
      color: #1e3a8a;
      margin-bottom: 5px;
      letter-spacing: -1px;
    }

    .section {
      margin-bottom: 25px;
      page-break-inside: avoid;
    }

    .value-box {
      background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%);
      padding: 18px;
      border-radius: 10px;
      margin: 12px 0;
      border-left: 5px solid #3b82f6;
      box-shadow: 0 2px 4px rgba(0,0,0,0.05);
    }

    .value-label {
      font-weight: 600;
      color: #1e40af;
      font-size: 11pt;
      margin-bottom: 6px;
    }

    .value-amount {
      font-size: 24pt;
      color: #2563eb;
      font-weight: 700;
      margin-top: 4px;
      letter-spacing: -0.5px;
    }

    .final-value-box {
      background: linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%);
      border-left: 5px solid #16a34a;
      padding: 22px;
      margin: 18px 0;
    }

    .final-value-amount {
      color: #15803d;
      font-size: 28pt;
      font-weight: 700;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      margin: 18px 0;
      font-size: 10pt;
      box-shadow: 0 2px 4px rgba(0,0,0,0.05);
    }

    th, td {
      border: 1px solid #e2e8f0;
      padding: 12px 14px;
      text-align: left;
    }

    th {
      background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
      color: white;
      font-weight: 600;
      text-transform: uppercase;
      font-size: 9pt;
      letter-spacing: 0.5px;
    }

    tr:nth-child(even) {
      background-color: #f8fafc;
    }

    tr:hover {
      background-color: #f1f5f9;
    }

    .glossary-item {
      margin-bottom: 16px;
      padding-left: 15px;
      border-left: 3px solid #e2e8f0;
    }

    .glossary-term {
      font-weight: 600;
      color: #1e40af;
      font-size: 11pt;
      margin-bottom: 4px;
    }

    .limiting-condition {
      margin-bottom: 10px;
      padding-left: 20px;
      position: relative;
    }

    .limiting-condition:before {
      content: "•";
      position: absolute;
      left: 8px;
      color: #3b82f6;
      font-weight: bold;
      font-size: 14pt;
    }

    .draft-watermark {
      position: fixed;
      top: 45%;
      left: 0;
      right: 0;
      text-align: center;
      font-size: 64pt;
      font-weight: 800;
      color: rgba(220, 38, 38, 0.12);
      transform: rotate(-30deg);
      z-index: 0;
      pointer-events: none;
    }

    .signature-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 30px;
      margin-top: 30px;
    }

    .signature-box {
      border-top: 1px solid #1e293b;
      padding-top: 8px;
      font-size: 10pt;
      margin-top: 50px;
    }

    .seal-box {
      display: flex;
      gap: 20px;
      align-items: center;
      border: 2px solid #16a34a;
      border-radius: 8px;
      padding: 16px;
      margin-top: 30px;
      page-break-inside: avoid;
      background: #f0fdf4;
    }

    .seal-box img {
      width: 110px;
      height: 110px;
    }

    .footer {
      margin-top: 40px;
      text-align: center;
      font-size: 9pt;
      color: #64748b;
      border-top: 3px solid #e2e8f0;
      padding-top: 20px;
      page-break-inside: avoid;
    }

    .metadata {
      background: #f8fafc;
      padding: 15px;
      border-radius: 8px;
      font-size: 9pt;
      margin-top: 15px;
      font-family: 'Courier New', monospace;
      border: 1px solid #e2e8f0;
    }

    .metadata div {
      margin: 4px 0;
    }

    .warning-box {
      background: linear-gradient(135deg, #fef3c7 0%, #fde68a 100%);
      border: 2px solid #f59e0b;
      border-radius: 8px;
      padding: 16px;
      margin: 18px 0;
      box-shadow: 0 2px 4px rgba(245, 158, 11, 0.1);
    }

    .warning-box strong {
      color: #92400e;
      font-size: 11pt;
    }

    p {
      text-align: justify;
      margin-bottom: 10px;
      line-height: 1.7;
    }

    .page-break {
      page-break-after: always;
    }

    .highlight-box {
      background: #fef9e7;
      border-left: 4px solid #f59e0b;
      padding: 12px 16px;
      margin: 12px 0;
      border-radius: 4px;
    }

    .info-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin: 15px 0;
    }

    .info-card {
      background: #f8fafc;
      padding: 12px;
      border-radius: 6px;
      border: 1px solid #e2e8f0;
    }

    .info-card-label {
      font-size: 9pt;
      color: #64748b;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 4px;
      font-weight: 600;
    }

    .info-card-value {
      font-size: 13pt;
      color: #1e293b;
      font-weight: 600;
    }

    .photo-gallery {
      margin-top: 30px;
      page-break-inside: avoid;
    }

    .photo-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin: 20px 0;
    }

    .photo-item {
      page-break-inside: avoid;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      overflow: hidden;
      background: white;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }

    .photo-item img {
      width: 100%;
      height: 280px;
      object-fit: cover;
      display: block;
    }

    .photo-info {
      padding: 12px;
      background: #f8fafc;
    }

    .photo-category {
      font-weight: 600;
      color: #1e40af;
      font-size: 10pt;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 4px;
    }

    .photo-caption {
      font-size: 9pt;
      color: #64748b;
      line-height: 1.4;
    }

    .no-photos-message {
      text-align: center;
      padding: 40px;
      background: #f8fafc;
      border-radius: 8px;
      color: #64748b;
      font-style: italic;
    }

    .mb-4 {
      margin-bottom: 16px;
    }

    .mt-4 {
      margin-top: 16px;
    }

    @media print {
      body {
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }

      .page-break {
        page-break-after: always;
      }

      .section {
        page-break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  ${seal ? "" : '<div class="draft-watermark">BORRADOR — SIN VALIDEZ</div>'}
  <div class="header">
    <div class="logo">TasaciónEC</div>
    <h1>REPORTE DE VALORACIÓN INMOBILIARIA</h1>
    <div class="subtitle"><strong>Sistema de Avalúo Automatizado</strong></div>
    <div class="subtitle">Conforme a las Normativas de la Superintendencia de Bancos y Seguros (SBS) de Ecuador</div>
    <div class="subtitle" style="margin-top: 12px; font-size: 11pt; color: #1e40af;"><strong>${seal ? "Fecha de Emisión" : "Fecha del borrador"}:</strong> ${formattedDate}</div>
    <div class="subtitle"><strong>Informe N.º ${report.id}</strong> · ${versionLine}${tpl.institution ? ` · ${tpl.institution}` : ""}</div>
    ${meta.version > 1 && meta.revisionReason ? `<div class="subtitle"><strong>Motivo de la revisión:</strong> ${meta.revisionReason}</div>` : ""}
    ${seal ? `<div class="subtitle"><strong>Código de verificación:</strong> ${sealCode}</div>` : '<div class="subtitle" style="color:#dc2626;"><strong>Documento de trabajo: no ha sido aprobado.</strong></div>'}
  </div>

  <div class="section">
    <h2>1. INFORMACIÓN DE LA PROPIEDAD</h2>
    <table>
      <tr><th>Campo</th><th>Valor</th></tr>
      <tr><td><strong>Dirección</strong></td><td>${property.address}</td></tr>
      <tr><td><strong>Ciudad</strong></td><td>${property.city}, ${property.state}</td></tr>
      <tr><td><strong>Tipo de Propiedad</strong></td><td>${tipoPropiedad}</td></tr>
      <tr><td><strong>Coordenadas GPS</strong></td><td>Lat: ${property.latitude}, Lng: ${property.longitude}</td></tr>
      <tr><td><strong>Área del Terreno</strong></td><td>${property.landArea || "N/A"} m²</td></tr>
      <tr><td><strong>Área Construida</strong></td><td>${property.builtArea || "N/A"} m²</td></tr>
      ${property.bedrooms ? `<tr><td><strong>Dormitorios</strong></td><td>${property.bedrooms}</td></tr>` : ""}
      ${property.bathrooms ? `<tr><td><strong>Baños</strong></td><td>${property.bathrooms}</td></tr>` : ""}
      ${property.yearBuilt ? `<tr><td><strong>Año de Construcción</strong></td><td>${property.yearBuilt}</td></tr>` : ""}
      ${property.inspectionDate ? `<tr><td><strong>Fecha de Inspección</strong></td><td>${new Date(property.inspectionDate).toLocaleDateString("es-EC")}</td></tr>` : ""}
    </table>
  </div>

  ${
    property.propertyRegime
      ? `<div class="section">
    <h2>1.1 INFORMACIÓN DE CUMPLIMIENTO SBS</h2>
    <table>
      <tr><th>Campo</th><th>Valor</th></tr>
      <tr><td><strong>Régimen de Propiedad</strong></td><td>${regimen}</td></tr>
      ${property.inspectionDate ? `<tr><td><strong>Fecha de Inspección Física</strong></td><td>${new Date(property.inspectionDate).toLocaleDateString("es-EC")}</td></tr>` : ""}
      ${property.personPresentAtInspection ? `<tr><td><strong>Persona Presente en Inspección</strong></td><td>${property.personPresentAtInspection}</td></tr>` : ""}
      ${property.socioeconomicLevel ? `<tr><td><strong>Nivel Socioeconómico del Sector</strong></td><td>${nivelSocio}</td></tr>` : ""}
      ${property.saturationIndex ? `<tr><td><strong>Índice de Saturación</strong></td><td>${property.saturationIndex}%</td></tr>` : ""}
      ${property.cos ? `<tr><td><strong>COS (Coef. Ocupación Suelo)</strong></td><td>${property.cos}</td></tr>` : ""}
      ${property.cus ? `<tr><td><strong>CUS (Coef. Utilización Suelo)</strong></td><td>${property.cus}</td></tr>` : ""}
      ${property.numberOfFacades ? `<tr><td><strong>Número de Fachadas</strong></td><td>${property.numberOfFacades}</td></tr>` : ""}
      ${property.type === "APARTMENT" && property.aliquotPercentage ? `<tr><td><strong>Alícuota (Propiedad Horizontal)</strong></td><td>${property.aliquotPercentage}%</td></tr>` : ""}
      ${property.rentableUnits ? `<tr><td><strong>Unidades Arrendables</strong></td><td>${property.rentableUnits}</td></tr>` : ""}
      ${property.hasMaintenanceLogs !== null ? `<tr><td><strong>Registros de Mantenimiento</strong></td><td>${property.hasMaintenanceLogs ? "Sí" : "No"}</td></tr>` : ""}
    </table>
    ${
      property.panoramicCharacteristics
        ? `
    <div class="mt-4">
      <h4>Características Panorámicas:</h4>
      <p style="font-size: 10pt; color: #374151;">${property.panoramicCharacteristics}</p>
    </div>
    `
        : ""
    }
    ${
      property.easementsAndRestrictions
        ? `
    <div class="mt-4">
      <h4>Servidumbres y Restricciones:</h4>
      <p style="font-size: 10pt; color: #374151;">${property.easementsAndRestrictions}</p>
    </div>
    `
        : ""
    }
  </div>`
      : ""
  }

  ${
    hasRegistryData
      ? `<div class="section">
    <h2>1.2 SITUACIÓN LEGAL — REGISTRO DE LA PROPIEDAD</h2>
    <table>
      <tr><th>Campo</th><th>Valor</th></tr>
      ${property.registrationNumber ? `<tr><td><strong>N.º de inscripción</strong></td><td>${property.registrationNumber}</td></tr>` : ""}
      ${property.registryOffice ? `<tr><td><strong>Registro de la Propiedad</strong></td><td>${property.registryOffice}</td></tr>` : ""}
      <tr><td><strong>Certificado de gravámenes</strong></td><td>${property.registryCertificateNumber ? `N.º ${property.registryCertificateNumber}` : "No se presentó"}${property.registryCertificateDate ? ` del ${shortDate(property.registryCertificateDate)}` : ""}</td></tr>
      <tr><td><strong>Gravámenes (hipotecas, embargos)</strong></td><td>${property.hasLiens ? "Sí" : "No registra"}</td></tr>
      <tr><td><strong>Limitaciones de dominio</strong></td><td>${property.hasEncumbrances ? "Sí" : "No registra"}</td></tr>
    </table>
    ${property.liensDetails ? `<p style="font-size:10pt;color:#374151;"><strong>Detalle:</strong> ${property.liensDetails}</p>` : ""}
  </div>`
      : ""
  }

  ${
    seismic
      ? `<div class="section">
    <h2>1.3 PELIGRO SÍSMICO (NEC-SE-DS)</h2>
    <table>
      <tr><th>Campo</th><th>Valor</th></tr>
      <tr><td><strong>Zona sísmica</strong></td><td>${seismic.zone} — peligro ${seismic.hazard.toLowerCase()}</td></tr>
      <tr><td><strong>Factor Z</strong></td><td>${seismic.z.toFixed(2)} g${seismic.zone === "VI" ? " (≥ 0,50)" : ""}</td></tr>
      <tr><td><strong>Perfil de suelo</strong></td><td>${seismic.soil ? `Tipo ${seismic.soil}: ${seismic.soilLabel}` : "No determinado"}</td></tr>
    </table>
    ${seismic.warning ? `<div class="warning-box"><strong>OBSERVACIÓN:</strong> ${seismic.warning}</div>` : ""}
  </div>`
      : ""
  }

  <div class="section">
    <h2>2. VALORACIÓN${report.valuationObject ? ` - ${objetoAvaluo}` : ""}</h2>
    ${
      report.valuationObject
        ? `
    <div class="highlight-box mb-4">
      <p><strong>Objeto del Avalúo:</strong> ${objetoAvaluo}</p>
    </div>
    `
        : ""
    }
    <div class="info-grid">
      <div class="value-box">
        <div class="value-label">Valor de Mercado</div>
        <div style="font-size: 9pt; color: #64748b; margin-bottom: 6px;">Método de Homologación</div>
        <div class="value-amount">${money(report.marketValue)}</div>
        ${weightLabel(report.marketWeight)}
      </div>
      <div class="value-box">
        <div class="value-label">Valor de Costo</div>
        <div style="font-size: 9pt; color: #64748b; margin-bottom: 6px;">Método de Reemplazo</div>
        <div class="value-amount">${money(report.costValue)}</div>
        ${weightLabel(report.costWeight)}
      </div>
    </div>
    ${
      report.incomeValue
        ? `
    <div class="value-box">
      <div class="value-label">Valor de Renta</div>
      <div style="font-size: 9pt; color: #64748b; margin-bottom: 6px;">Método de Capitalización</div>
      <div class="value-amount">$${Math.round(report.incomeValue).toLocaleString("es-EC")}</div>
      ${weightLabel(report.incomeWeight)}
    </div>
    `
        : ""
    }
    <div class="final-value-box">
      <div class="value-label" style="color: #15803d; font-size: 13pt;">VALOR FINAL AVALUADO</div>
      <div class="final-value-amount">$${Math.round(report.finalValue || 0).toLocaleString("es-EC")}</div>
    </div>
    <table>
      <tr><th>Concepto</th><th>Valor</th></tr>
      <tr><td>Valor de Realización${report.realizationPercent ? ` (${report.realizationPercent} % del valor de mercado)` : ""}</td><td>${money(report.realizationValue)}</td></tr>
      ${report.cadastralValue ? `<tr><td>Valor Catastral (referencial)</td><td>${money(report.cadastralValue)}</td></tr>` : ""}
    </table>
  </div>

  <div class="section">
    <h2>3. GLOSARIO DE TÉRMINOS Y DEFINICIONES DE VALOR</h2>

    <div class="glossary-item">
      <div class="glossary-term">Valor de Mercado:</div>
      <p>El precio más probable por el cual una propiedad se intercambiaría entre un comprador y un vendedor dispuestos, ambos razonablemente informados, actuando sin presión y en condiciones normales de mercado.</p>
    </div>

    <div class="glossary-item">
      <div class="glossary-term">Valor de Reposición o Costo:</div>
      <p>El costo de construir una réplica exacta de la propiedad a precios actuales, menos la depreciación acumulada, más el valor del terreno.</p>
    </div>

    <div class="glossary-item">
      <div class="glossary-term">Valor de Capitalización de Rentas:</div>
      <p>El valor presente de los ingresos futuros que la propiedad puede generar, calculado mediante la aplicación de una tasa de capitalización al ingreso neto operativo.</p>
    </div>

    <div class="glossary-item">
      <div class="glossary-term">Valor de Liquidación:</div>
      <p>El precio que se espera obtener en una venta forzada o bajo presión de tiempo, generalmente inferior al valor de mercado.</p>
    </div>

    <div class="glossary-item">
      <div class="glossary-term">Depreciación:</div>
      <p>La pérdida de valor de una propiedad debido al paso del tiempo, desgaste físico, obsolescencia funcional o factores externos.</p>
    </div>

    <div class="glossary-item">
      <div class="glossary-term">Vida Útil:</div>
      <p>El período durante el cual se espera que una propiedad o componente mantenga su funcionalidad y valor económico.</p>
    </div>
  </div>

  <div class="section page-break">
    <h2>4. DECLARACIONES Y CONDICIONES LIMITANTES</h2>

    <h3>4.1 Propósito y Alcance</h3>
    ${toParagraphs(fill(tpl.scopeText))}

    <h3>4.2 Condiciones Específicas de Este Avalúo</h3>
    <div class="limiting-condition">
      La inspección de la propiedad se realizó el ${property.inspectionDate ? new Date(property.inspectionDate).toLocaleDateString("es-EC") : "fecha indicada en el reporte"}.
    </div>
    <div class="limiting-condition">
      Las medidas y áreas reportadas se basan en ${property.areaOnSite ? "mediciones realizadas en sitio" : "información proporcionada por el propietario o documentos legales"}.
    </div>
    <div class="limiting-condition">
      El enfoque de mercado se basó en ${snapComparables.length || marketData.comparablesCount || 0} comparable(s) homologado(s).
    </div>
    ${calcWarnings.map((w) => `<div class="limiting-condition">CONDICIÓN LIMITANTE: ${w}</div>`).join("")}
    ${!property.areaAccordingToDeed ? '<div class="limiting-condition">No se proporcionó documentación legal de la propiedad, por lo que las áreas reportadas no han sido verificadas contra escrituras.</div>' : ""}

    <h3>4.3 Vigencia</h3>
    <div class="limiting-condition">${validityText}</div>

    <h3>4.4 Supuestos y Condiciones Limitantes Generales</h3>
    ${tpl.limitingConditions.map((c: string) => `<div class="limiting-condition">${fill(c)}</div>`).join("")}

    <div class="warning-box">
      <strong>IMPORTANTE:</strong> Este avalúo ha sido preparado de acuerdo con las normativas de la Superintendencia de Bancos y Seguros (SBS) de Ecuador (Anexo 1, Sección 3) y los estándares internacionales de valoración.
    </div>

    <div class="warning-box">
      <strong>AUTENTICIDAD DEL DOCUMENTO:</strong> ${seal ? `Este informe fue aprobado y sellado. Su autenticidad e integridad pueden comprobarse con el código <strong>${sealCode}</strong> en ${sealUrl}, donde además se puede verificar que el archivo no ha sido modificado.` : "Este documento es un borrador y no tiene validez hasta su aprobación."}
    </div>
  </div>

  <div class="section">
    <h2>5. DESCRIPCIÓN DEL ENTORNO</h2>
    ${toParagraphs(report.environmentDescription)}
  </div>

  <div class="section">
    <h2>6. DESCRIPCIÓN TÉCNICA</h2>
    ${toParagraphs(report.technicalDescription)}
  </div>

  <div class="section">
    <h2>7. JUSTIFICACIÓN DEL VALOR</h2>
    ${toParagraphs(report.valueJustification)}
    <p style="font-size:8.5pt;color:#64748b;margin-top:10px;">
      Las secciones 5 a 7 se redactaron con asistencia de inteligencia artificial${report.textsEditedAt ? ", fueron corregidas por el perito" : ""}${report.textsReviewedAt ? ` y revisadas y validadas por el perito el ${shortDate(report.textsReviewedAt)}` : " y están pendientes de revisión por el perito"}, quien asume su contenido.
    </p>
  </div>

  ${
    property.photos && property.photos.length > 0
      ? `
  <div class="section page-break">
    <h2>8. ANEXO FOTOGRÁFICO</h2>
    <p>A continuación se presentan las fotografías del inmueble evaluado, organizadas por categoría para facilitar la comprensión visual de sus características y estado de conservación.</p>

    <div class="photo-gallery">
      <div class="photo-grid">
        ${property.photos
          .map((photo) => {
            const categoryLabels: Record<string, string> = {
              facade: "Fachada",
              interior: "Interior",
              kitchen: "Cocina",
              bathroom: "Baño",
              damage: "Daño/Patología",
              document: "Documento",
            };

            const categoryLabel =
              categoryLabels[photo.category] || photo.category;

            return `
            <div class="photo-item">
              <img src="${photo.url}" alt="${categoryLabel}" />
              <div class="photo-info">
                <div class="photo-category">${categoryLabel}</div>
                ${photo.caption ? `<div class="photo-caption">${photo.caption}</div>` : ""}
              </div>
            </div>
          `;
          })
          .join("")}
      </div>
    </div>
  </div>
  `
      : `
  <div class="section">
    <h2>8. ANEXO FOTOGRÁFICO</h2>
    <div class="no-photos-message">
      No se adjuntaron fotografías para esta propiedad.
    </div>
  </div>
  `
  }

  <div class="section">
    <h2>9. DESGLOSE DE COSTOS</h2>
    <table>
      <tr><th>Concepto</th><th>Valor</th></tr>
      <tr><td>Valor del Terreno</td><td>$${Math.round(report.landValue || 0).toLocaleString("es-EC")}</td></tr>
      <tr><td>Costo de Reposición Nuevo de la Construcción</td><td>${money(replacementCostNew)}</td></tr>
      <tr><td>Depreciación (${metodoDep})</td><td style="color: #dc2626; font-weight: 600;">-$${Math.round(report.depreciationAmount || 0).toLocaleString("es-EC")}</td></tr>
      <tr><td>Construcción Depreciada</td><td>${money(report.constructionCost)}</td></tr>
      ${report.additionalWorksCost && report.additionalWorksCost > 0 ? `<tr><td>Obras Adicionales</td><td>$${Math.round(report.additionalWorksCost).toLocaleString("es-EC")}</td></tr>` : ""}
      <tr style="background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%); font-weight: 700;">
        <td>TOTAL VALOR DE COSTO</td>
        <td style="color: #2563eb;">$${Math.round(report.costValue || 0).toLocaleString("es-EC")}</td>
      </tr>
    </table>

    <h3>Análisis de Depreciación</h3>
    <table>
      <tr><th>Parámetro</th><th>Valor</th></tr>
      <tr><td>Método de Depreciación</td><td><strong>${metodoDep}</strong></td></tr>
      <tr><td>Edad Cronológica</td><td>${report.chronologicalAge || 0} años</td></tr>
      <tr><td>Vida Útil Total</td><td>${report.totalUsefulLife || 0} años</td></tr>
      <tr><td>Vida Útil Remanente</td><td>${report.remainingUsefulLife ? report.remainingUsefulLife.toFixed(2) : "0"} años</td></tr>
      <tr><td>Porcentaje de Depreciación</td><td><strong>${(snap.depreciationIndices?.depreciationPercent ?? 0).toFixed(2)}%</strong></td></tr>
    </table>
    ${
      snap.rates
        ? `<h3>Valores Unitarios Aplicados</h3>
    <table>
      <tr><th>Concepto</th><th>Valor y fuente</th></tr>
      ${rateRow("Suelo", snap.rates.land)}
      ${rateRow("Construcción (reposición nueva)", snap.rates.construction)}
    </table>`
        : ""
    }
  </div>

  ${
    report.incomeValue
      ? `
  <div class="section">
    <h2>10. ANÁLISIS DE CAPITALIZACIÓN DE RENTAS</h2>
    <table>
      <tr><th>Concepto</th><th>Valor</th></tr>
      <tr><td>Renta Mensual Estimada</td><td>$${Math.round(report.estimatedMonthlyRent || 0).toLocaleString("es-EC")}</td></tr>
      <tr><td>Ingreso Bruto Anual</td><td>$${Math.round(report.annualGrossIncome || 0).toLocaleString("es-EC")}</td></tr>
      <tr><td>Gastos Operativos Anuales</td><td style="color: #dc2626; font-weight: 600;">-$${Math.round(report.operatingExpenses || 0).toLocaleString("es-EC")}</td></tr>
      <tr><td>Ingreso Neto Anual</td><td>$${Math.round(report.annualNetIncome || 0).toLocaleString("es-EC")}</td></tr>
      <tr><td>Tasa de Capitalización</td><td>${report.capitalizationRate}%</td></tr>
      <tr style="background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%); font-weight: 700;">
        <td>VALOR POR CAPITALIZACIÓN</td>
        <td style="color: #2563eb;">$${Math.round(report.incomeValue).toLocaleString("es-EC")}</td></tr>
    </table>
  </div>
  `
      : ""
  }

  ${
    snapComparables.length
      ? `
  <div class="section page-break">
    <h2>11. ENFOQUE DE MERCADO — HOMOLOGACIÓN DE COMPARABLES</h2>
    <table style="font-size: 8pt;">
      <tr><th>#</th><th>Dirección</th><th>Precio</th><th>Área m²</th><th>$/m²</th><th>F. neg.</th><th>F. ubic.</th><th>F. sup.</th><th>F. edad</th><th>F. calid.</th><th>F. otros</th><th>F. total</th><th>$/m² homol.</th></tr>
      ${snapComparables
        .map(
          (c, i) => `<tr${c.included ? "" : ' style="color:#9ca3af"'}><td>${i + 1}</td><td>${c.address}${c.included ? "" : " (excluido)"}</td><td>${money(c.price)}</td><td>${c.area}</td><td>${money2(c.pricePerM2)}</td><td>${c.factors.negotiation}</td><td>${c.factors.location}</td><td>${c.factors.size}</td><td>${c.factors.age}</td><td>${c.factors.quality}</td><td>${c.factors.other}</td><td>${Number(c.totalFactor).toFixed(3)}</td><td><strong>${money2(c.homologatedPricePerM2)}</strong></td></tr>`,
        )
        .join("")}
    </table>
    <table>
      <tr><th>Estadístico</th><th>Valor</th></tr>
      <tr><td>Comparables incluidos</td><td>${marketData.comparablesCount}</td></tr>
      <tr><td>Media del $/m² homologado</td><td>${money2(marketData.meanPricePerM2)}</td></tr>
      <tr><td>Mediana</td><td>${money2(marketData.medianPricePerM2)}</td></tr>
      <tr><td>Desviación estándar</td><td>${money2(marketData.stdDevPricePerM2)}</td></tr>
      <tr><td>Coeficiente de variación</td><td>${marketData.coefficientOfVariation === null || marketData.coefficientOfVariation === undefined ? "—" : (marketData.coefficientOfVariation * 100).toFixed(1) + " %"}</td></tr>
      <tr><td>Área de referencia del inmueble</td><td>${marketData.subjectArea ?? "—"} m²</td></tr>
      <tr style="font-weight: 700;"><td>VALOR INDICADO POR MERCADO</td><td>${money(report.marketValue)}</td></tr>
    </table>
    <p style="font-size: 9pt;">Factores mayores que 1 corresponden a comparables inferiores al inmueble valorado y menores que 1 a comparables superiores. El valor indicado es la media del precio homologado por m² multiplicada por el área de referencia del inmueble.</p>
  </div>`
      : ""
  }

  ${
    report.reconciliationNotes
      ? `
  <div class="section">
    <h2>12. CONCILIACIÓN DE VALORES</h2>
    <table>
      <tr><th>Enfoque</th><th>Valor indicado</th><th>Ponderación</th></tr>
      <tr><td>Mercado (homologación)</td><td>${money(report.marketValue)}</td><td>${report.marketWeight ?? 0} %</td></tr>
      <tr><td>Costo (reposición depreciada)</td><td>${money(report.costValue)}</td><td>${report.costWeight ?? 0} %</td></tr>
      <tr><td>Renta (capitalización)</td><td>${money(report.incomeValue)}</td><td>${report.incomeWeight ?? 0} %</td></tr>
      <tr style="font-weight: 700;"><td>VALOR FINAL CONCILIADO</td><td>${money(report.finalValue)}</td><td>100 %</td></tr>
    </table>
    <h3>Justificación del perito</h3>
    ${toParagraphs(report.reconciliationNotes)}
  </div>`
      : ""
  }

  <div class="section page-break">
    <h2>13. CERTIFICACIÓN Y FIRMAS</h2>
    ${toParagraphs(fill(tpl.certificationText))}
    <h3>Declaración de independencia</h3>
    <p>${INDEPENDENCE_TEXT}</p>
    <p style="font-size:9pt;color:#475569;">${report.independenceDeclaredAt ? `Declaración suscrita por el perito al enviar el informe a revisión, el ${shortDate(report.independenceDeclaredAt)}.` : "Pendiente: el perito la suscribe al enviar el informe a revisión."}</p>
    <div class="signature-grid">
      <div class="signature-box">
        <strong>${authorLine || "Perito valuador"}</strong><br/>
        Perito valuador${author?.professionalRegistry ? ` · Registro: ${author.professionalRegistry}` : ""}<br/>
        ${author?.identification ? `C.I./RUC: ${author.identification}<br/>` : ""}
        <span style="font-size: 8pt; color: #64748b;">Firma electrónica del perito</span>
      </div>
      <div class="signature-box">
        <strong>${seal ? sealApprover : "Pendiente de aprobación"}</strong><br/>
        Revisión y aprobación técnica<br/>
        ${seal ? `Aprobado el ${formattedDate}` : ""}
      </div>
    </div>
    ${
      seal
        ? `<div class="seal-box">
      ${qrDataUrl ? `<img src="${qrDataUrl}" alt="QR de verificación" />` : ""}
      <div>
        <div style="font-weight: 700; color: #15803d; font-size: 12pt;">INFORME APROBADO Y SELLADO</div>
        <div>Código de verificación: <strong style="font-size: 13pt; letter-spacing: 1px;">${sealCode}</strong></div>
        <div style="font-size: 9pt;">Verifique la autenticidad en: ${sealUrl}</div>
        <div style="font-size: 8pt; color: #64748b; margin-top: 6px;">En esa página puede comprobar que el archivo que recibió es idéntico al emitido. Si fue firmado electrónicamente, la firma puede validarse además con FirmaEC.</div>
      </div>
    </div>`
        : ""
    }
    ${tpl.footerText ? `<div style="margin-top: 20px; font-size: 9pt; color: #475569;">${toParagraphs(tpl.footerText)}</div>` : ""}
  </div>

  <div class="footer">
    <div class="highlight-box">
      <p style="margin: 0;"><strong>Huella del contenido (SHA-256):</strong> ${report.documentHash}</p>
    </div>
    <p><strong>Timestamp de Generación:</strong> ${reportTimestamp}</p>
    <p><strong>Fecha y Hora de Emisión:</strong> ${formattedDate}</p>
    <div class="metadata">
      <div><strong>Reporte ID:</strong> ${report.id}</div>
      <div><strong>Propiedad ID:</strong> ${property.id}</div>
      <div><strong>Método de Cálculo:</strong> ${metodoDep}</div>
      <div><strong>Estado:</strong> ${estadoReporte}</div>
    </div>
    <p style="margin-top: 20px; font-weight: 600;">Cálculos realizados con TasaciónEC; las conclusiones y la responsabilidad del avalúo son del perito firmante.</p>
    <p style="font-size: 8pt;">© ${new Date().getFullYear()} TasaciónEC - Todos los derechos reservados</p>
  </div>
</body>
</html>
  `;
}

type ReportForPdf = NonNullable<
  Awaited<ReturnType<typeof loadReportForPdf>>
>;

export function loadReportForPdf(reportId: number) {
  return db.valuationReport.findUnique({
    where: { id: reportId },
    include: reportPdfInclude,
  });
}

/**
 * Genera el PDF de un informe. Sin `seal` es un borrador (marca de agua); con
 * `seal` es el documento definitivo que se emite al aprobar.
 */
export async function renderReportPdf(
  report: ReportForPdf,
  seal: PdfSeal | null,
): Promise<Buffer> {
  // Las fotos están en un bucket privado: el navegador del servidor las
  // descarga con URLs firmadas del endpoint interno.
  const photos = await withSignedPhotoUrls(report.property.photos, {
    internal: true,
  });
  const qrDataUrl = seal
    ? await QRCode.toDataURL(seal.verifyUrl, { margin: 1, width: 220 })
    : null;
  const html = generateReportHTML(
    report,
    { ...report.property, photos },
    seal,
    qrDataUrl,
  );
  return generatePDFFromHTML(html);
}

/** Documento a entregar: firmado > sellado > borrador. */
function bestDocument(report: {
  id: number;
  version: number;
  signedPdfKey: string | null;
  sealedPdfKey: string | null;
  pdfKey: string | null;
}) {
  if (report.signedPdfKey)
    return { key: report.signedPdfKey, kind: "SIGNED" as const };
  if (report.sealedPdfKey)
    return { key: report.sealedPdfKey, kind: "SEALED" as const };
  if (report.pdfKey) return { key: report.pdfKey, kind: "DRAFT" as const };
  return null;
}

async function documentUrl(
  report: Parameters<typeof bestDocument>[0],
): Promise<{ url: string; kind: "SIGNED" | "SEALED" | "DRAFT" } | null> {
  const doc = bestDocument(report);
  if (!doc) return null;
  const suffix =
    doc.kind === "SIGNED" ? "firmado" : doc.kind === "SEALED" ? "aprobado" : "borrador";
  return {
    kind: doc.kind,
    url: await signedDownloadUrl(doc.key, {
      fileName: `informe-${report.id}-v${report.version}-${suffix}.pdf`,
    }),
  };
}

async function assertCanRead(
  report: { userId: number },
  user: { id: number; role: "APPRAISER" | "SUPERVISOR" | "ADMIN"; email: string; name: string },
) {
  if (report.userId !== user.id && !isReviewer(user)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
}

/**
 * Devuelve el PDF del informe. Si ya fue aprobado entrega el documento
 * sellado (o el firmado); nunca lo regenera. Si no, genera un borrador.
 */
export const generatePDF = protectedProcedure
  .input(z.object({ reportId: z.number() }))
  .mutation(async ({ input, ctx }) => {
    const report = await loadReportForPdf(input.reportId);
    if (!report) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
    }
    await assertCanRead(report, ctx.user);

    if (report.sealedPdfKey) {
      const doc = await documentUrl(report);
      return { pdfUrl: doc!.url, kind: doc!.kind, report };
    }
    if (report.status === "GENERATING") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "El informe todavía se está generando.",
      });
    }

    try {
      const pdfBuffer = await renderReportPdf(report, null);
      const objectKey = `reports/report-${report.id}-v${report.version}-draft-${Date.now()}.pdf`;
      await putObject(objectKey, pdfBuffer, "application/pdf");

      const updatedReport = await db.valuationReport.update({
        where: { id: report.id },
        data: { pdfKey: objectKey },
      });

      await db.auditLog.create({
        data: {
          userId: ctx.user.id,
          action: "PDF_GENERATED",
          entity: "ValuationReport",
          entityId: report.id,
          reportId: report.id,
          propertyId: report.propertyId,
          metadata: JSON.stringify({ objectKey, kind: "DRAFT" }),
        },
      });

      const doc = await documentUrl(updatedReport);
      return { pdfUrl: doc!.url, kind: doc!.kind, report: updatedReport };
    } catch (error) {
      console.error("Error generating PDF:", error);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to generate PDF",
      });
    }
  });

/** URL firmada (1 h) del mejor documento disponible, sin regenerar nada. */
export const getReportDocumentUrl = protectedProcedure
  .input(z.object({ reportId: z.number() }))
  .query(async ({ input, ctx }) => {
    const report = await db.valuationReport.findUnique({
      where: { id: input.reportId },
      select: {
        id: true,
        userId: true,
        version: true,
        signedPdfKey: true,
        sealedPdfKey: true,
        pdfKey: true,
      },
    });
    if (!report) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
    }
    await assertCanRead(report, ctx.user);
    return documentUrl(report);
  });
