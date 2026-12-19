import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { Prisma, ValuationObject } from "@prisma/client";
import { protectedProcedure, roleProcedure, isReviewer } from "../main";
import { checkReportTransition } from "~/server/valuation/reportWorkflow";
import { db } from "~/server/db";
import { generateText } from "ai";
import { reportModel } from "~/server/ai";
import {
  buildParametersSnapshot,
  propertyValuationInclude,
  QUALITY_LABELS,
  resolveValuation,
  valuationInputSchema,
} from "~/server/valuation/resolve";
import crypto from "crypto";
import { env } from "~/server/env";
import {
  generateVerificationCode,
  sha256Hex,
  verifyUrl,
  checkSignedPdf,
} from "~/server/valuation/seal";
import { snapshotFromTemplate } from "~/server/valuation/templates";
import {
  DEFAULT_VALIDITY_MONTHS,
  computeValidUntil,
  consentIssue,
  submissionIssues,
} from "~/server/valuation/compliance";
import {
  deleteObject,
  getObjectBuffer,
  putObject,
  signedUploadUrl,
  withSignedPhotoUrls,
} from "~/server/storage";
import { loadReportForPdf, renderReportPdf } from "./pdf";

const generateReportInputSchema = valuationInputSchema.extend({
  // null/ausente = plantilla predeterminada para el propósito del avalúo
  templateId: z.number().int().nullable().optional(),
  // Obligatorio cuando ya existe un informe aprobado de esta propiedad
  revisionReason: z.string().trim().max(5000).optional(),
});

/** Plantilla a usar: la elegida, la predeterminada del propósito o la general. */
async function pickTemplate(
  templateId: number | null | undefined,
  purpose: string | null | undefined,
) {
  if (templateId) {
    const t = await db.reportTemplate.findUnique({ where: { id: templateId } });
    if (!t || !t.active) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "La plantilla seleccionada no existe o fue desactivada.",
      });
    }
    return t;
  }
  const defaults = await db.reportTemplate.findMany({
    where: { active: true, isDefault: true },
    orderBy: { updatedAt: "desc" },
  });
  return (
    defaults.find((t) => t.purpose && t.purpose === purpose) ??
    defaults.find((t) => !t.purpose) ??
    null
  );
}

/** Último informe aprobado y vigente de la propiedad (base de una revisión). */
/**
 * Huella (SHA-256) de los datos del informe. Se recalcula cuando el perito
 * corrige los textos, para que el hash siempre describa lo que se revisa.
 */
export function computeDocumentHash(r: {
  propertyId: number;
  marketValue: number | null;
  costValue: number | null;
  incomeValue: number | null;
  cadastralValue: number | null | undefined;
  realizationValue: number | null;
  finalValue: number | null;
  environmentDescription: string | null;
  technicalDescription: string | null;
  valueJustification: string | null;
  parametersSnapshot: unknown;
}): string {
  const reportData = {
    propertyId: r.propertyId,
    marketValue: r.marketValue,
    costValue: r.costValue,
    incomeValue: r.incomeValue,
    cadastralValue: r.cadastralValue,
    realizationValue: r.realizationValue,
    finalValue: r.finalValue,
    environmentDescription: r.environmentDescription,
    technicalDescription: r.technicalDescription,
    valueJustification: r.valueJustification,
    parametersSnapshot: r.parametersSnapshot,
  };
  return crypto.createHash("sha256").update(JSON.stringify(reportData)).digest("hex");
}

function currentApprovedReport(propertyId: number) {
  return db.valuationReport.findFirst({
    where: { propertyId, status: "APPROVED", supersededAt: null },
    orderBy: { version: "desc" },
    select: { id: true, version: true },
  });
}

// valuationRequest.valuationObject es texto libre; solo se guarda en el informe
// si corresponde a un valor del enum.
function toValuationObject(
  value: string | null | undefined,
): ValuationObject | undefined {
  return value && value in ValuationObject
    ? (value as ValuationObject)
    : undefined;
}

// ========== TRPC PROCEDURES ==========

export const generateReport = protectedProcedure
  .input(generateReportInputSchema)
  .mutation(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    // Get property with all related data
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
      include: propertyValuationInclude,
    });

    if (!property || property.userId !== userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Property not found or access denied",
      });
    }

    // LOPDP: sin consentimiento registrado no se procesan datos personales.
    const consent = consentIssue(property.valuationRequest, property.legalOwner);
    if (consent) {
      throw new TRPCError({ code: "BAD_REQUEST", message: consent });
    }

    // El cálculo se valida antes de llamar a la IA: si faltan tarifas, los
    // pesos no suman 100, etc., se informa sin crear el informe.
    const valuation = await resolveValuation(property, input);
    if (valuation.errors.length) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: valuation.errors.join(" "),
      });
    }

    // Versiones: si ya hay un informe aprobado, este es una revisión que lo
    // reemplazará cuando sea aprobado, y debe explicar por qué se corrige.
    const previous = await currentApprovedReport(property.id);
    const revisionReason = input.revisionReason?.trim() || null;
    if (previous && (!revisionReason || revisionReason.length < 20)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Ya existe un informe aprobado (N.º ${previous.id}, versión ${previous.version}). Indica el motivo de la revisión (mínimo 20 caracteres).`,
      });
    }
    const template = await pickTemplate(
      input.templateId,
      property.valuationRequest?.purpose,
    );
    const templateSnapshot = snapshotFromTemplate(template);

    const finalValue = valuation.finalValue!;
    const realizationValue = valuation.realizationValue!;
    const marketValue = valuation.market.value;
    const costValue = valuation.cost.value;
    const incomeValue = valuation.income?.value ?? null;
    const cadastralValue = input.cadastralValue;
    const parametersSnapshot = buildParametersSnapshot(property, input, valuation);
    const usd = (n: number | null | undefined) =>
      n === null || n === undefined ? "N/D" : `$${Math.round(n).toLocaleString("es-EC")}`;

    // Create report record
    const report = await db.valuationReport.create({
      data: {
        propertyId: input.propertyId,
        userId,
        status: "GENERATING",
        version: previous ? previous.version + 1 : 1,
        previousVersionId: previous?.id ?? null,
        revisionReason: previous ? revisionReason : null,
        templateId: template?.id ?? null,
        templateSnapshot: templateSnapshot as unknown as Prisma.InputJsonValue,
      },
    });

    try {
      const riskAssessment = property.riskAssessments[0];

      // ========== GENERATE ENVIRONMENT DESCRIPTION WITH STRUCTURED DATA ==========
      const environmentPrompt = `You are a professional real estate appraiser writing for a bank valuation report in Ecuador (complying with Superintendencia de Bancos regulations).

Property Details:
- Address: ${property.address}, ${property.city}, ${property.state}
- Type: ${property.type}
- Coordinates: ${property.latitude}, ${property.longitude}
${property.valuationRequest?.valuationObject ? `- Objeto del Avalúo: ${property.valuationRequest.valuationObject}` : ""}

LINDEROS (EXACT BOUNDARIES):
${property.northBoundaryLength ? `- Norte: ${property.northBoundaryLength}m, colinda con ${property.northBoundaryAdjacent || "N/A"}` : ""}
${property.southBoundaryLength ? `- Sur: ${property.southBoundaryLength}m, colinda con ${property.southBoundaryAdjacent || "N/A"}` : ""}
${property.eastBoundaryLength ? `- Este: ${property.eastBoundaryLength}m, colinda con ${property.eastBoundaryAdjacent || "N/A"}` : ""}
${property.westBoundaryLength ? `- Oeste: ${property.westBoundaryLength}m, colinda con ${property.westBoundaryAdjacent || "N/A"}` : ""}

ENTORNO Y CLASIFICACIÓN:
- Clasificación de Zona: ${property.zoneClassification || "No especificada"}
- Consolidación Urbana: ${property.urbanConsolidation || "No especificada"}
- Densidad Poblacional: ${property.populationDensity || "No especificada"}
- Nivel Socioeconómico: ${property.socioeconomicLevel || "No especificado"}
- Índice de Saturación: ${property.saturationIndex ? `${property.saturationIndex}%` : "No especificado"}
- Tipo de Vía: ${property.roadType || "No especificada"}
- Condición de Vía: ${property.roadCondition || "No especificada"}
- Acera Disponible: ${property.sidewalkAvailable ? "Sí" : "No"}

SERVICIOS PÚBLICOS DISPONIBLES:
- Agua Potable: ${property.hasPotableWater ? "✓" : "✗"}
- Alcantarillado Pluvial: ${property.hasStormDrainage ? "✓" : "✗"}
- Alcantarillado Sanitario: ${property.hasSanitarySewer ? "✓" : "✗"}
- Electricidad Aérea: ${property.hasElectricityAerial ? "✓" : "✗"}
- Electricidad Subterránea: ${property.hasElectricityUnderground ? "✓" : "✗"}
- Teléfono: ${property.hasTelephone ? "✓" : "✗"}
- Internet: ${property.hasInternet ? "✓" : "✗"}
- Alumbrado Público: ${property.hasStreetLighting ? "✓" : "✗"}
- Recolección de Basura: ${property.hasGarbageCollection ? "✓" : "✗"}

${
  riskAssessment
    ? `EVALUACIÓN DE RIESGOS:
- Riesgo General: ${riskAssessment.overallRisk}
- Riesgo de Inundación: ${riskAssessment.floodRisk}
- Riesgo Sísmico: ${riskAssessment.seismicRisk}
- Riesgo de Deslizamiento: ${riskAssessment.landslideRisk}
- Cercanía a Zonas Protegidas: ${riskAssessment.nearProtectedArea ? `Sí - ${riskAssessment.protectedAreaName} (${riskAssessment.distanceToProtectedArea}m)` : "No"}
- Cercanía a Zonas de Alto Riesgo: ${riskAssessment.nearHighRiskZone ? `Sí - ${riskAssessment.highRiskZoneType} (${riskAssessment.distanceToHighRiskZone}m)` : "No"}
- Puntos de Interés Cercanos: ${riskAssessment.nearbyPOIs.join(", ")}
- Calidad de Acceso: ${riskAssessment.accessQuality || "No evaluada"}
`
    : ""
}

${
  valuation.market.count > 0
    ? `CONTEXTO DE MERCADO - ${valuation.market.count} comparables homologados:
- Precio homologado promedio: ${usd(valuation.market.meanPricePerM2)} por m² (rango ${usd(valuation.market.minPricePerM2)} – ${usd(valuation.market.maxPricePerM2)})
- Coeficiente de variación: ${((valuation.market.coefficientOfVariation ?? 0) * 100).toFixed(1)} %
`
    : "CONTEXTO DE MERCADO: no se registraron comparables."
}

INSTRUCCIONES:
Escribe una descripción detallada de 3-4 párrafos del entorno y ubicación de la propiedad, incluyendo:
1. Características generales del área y nivel de desarrollo urbano (usar datos de consolidación urbana y densidad)
2. Servicios cercanos, comodidades y puntos de interés
3. Acceso, conectividad y opciones de transporte (mencionar tipo y condición de vía)
4. Calidad del vecindario y consideraciones de seguridad
5. Factores de riesgo y su impacto en el valor (usar datos estructurados de riesgos)
6. Tendencias del mercado y demanda en el área basada en propiedades comparables
7. Deseabilidad general y potencial de inversión de la ubicación

IMPORTANTE - CUMPLIMIENTO ESTRICTO SBS (Anexo 1, Sección 3.2.5):
- Usa ÚNICAMENTE los datos estructurados proporcionados. NO inventes información.
- Si un dato crítico no está disponible, DECLARA EXPLÍCITAMENTE esta limitación como "CONDICIÓN LIMITANTE" al inicio del párrafo correspondiente.
- Ejemplo: "CONDICIÓN LIMITANTE: No se proporcionó información sobre el nivel socioeconómico del sector, por lo que este análisis se basa en observaciones visuales durante la inspección."
- Todos los valores monetarios mencionados en el texto deben estar REDONDEADOS AL DÓLAR MÁS CERCANO, SIN CENTAVOS (Numeral 3.5.6).
- Ejemplo correcto: "$125,000" o "$850 por m²"
- Ejemplo incorrecto: "$125,450.75" o "$849.23 por m²"
- Cumple estrictamente con las normativas de la Superintendencia de Bancos y Seguros (SBS) de Ecuador.

Escribe en español, tono profesional, adecuado para documentación bancaria. Sé específico y analítico, referenciando los datos proporcionados.`;


      // ========== GENERATE TECHNICAL DESCRIPTION WITH GRANULAR SPECIFICATIONS ==========
      const technicalPrompt = `You are a professional real estate appraiser writing for a bank valuation report in Ecuador (complying with Superintendencia de Bancos regulations).

DATOS TÉCNICOS DE LA PROPIEDAD:
- Tipo: ${property.type}
- Régimen de Propiedad: ${property.propertyRegime || "No especificado"}
${property.type === "APARTMENT" && property.aliquotPercentage ? `- Alícuota (Propiedad Horizontal): ${property.aliquotPercentage}%` : ""}
- Área de Terreno: ${property.landArea || "N/A"} m²
- Área Construida: ${property.builtArea || "N/A"} m²
- Área según Escritura: ${property.areaAccordingToDeed || "N/A"} m²
- Área Medida en Sitio: ${property.areaOnSite || "N/A"} m²
${property.areaAccordingToDeed && property.areaOnSite ? `- Diferencia de Áreas: ${Math.abs(property.areaAccordingToDeed - property.areaOnSite).toFixed(2)} m² (${((Math.abs(property.areaAccordingToDeed - property.areaOnSite) / property.areaAccordingToDeed) * 100).toFixed(2)}%)` : ""}
- Frente: ${property.frontageWidth || "N/A"} m
- Número de Fachadas: ${property.numberOfFacades || "N/A"}
- Topografía: ${property.topography || "N/A"}
- Dormitorios: ${property.bedrooms || "N/A"}
- Baños: ${property.bathrooms || "N/A"}
- Pisos: ${property.floors || "N/A"}
- Parqueaderos: ${property.parking || "N/A"}
- Año de Construcción: ${property.yearBuilt || "N/A"}
- Estado de Conservación: ${property.conservationState || "N/A"}
- Estado de Ocupación: ${property.occupancyStatus || "N/A"}
${property.rentableUnits ? `- Unidades Arrendables: ${property.rentableUnits}` : ""}

ESPECIFICACIONES TÉCNICAS DETALLADAS (SBS 3.3):

Cimentación:
- Tipo: ${property.foundationType || "No especificado"}
- Descripción: ${property.foundationDescription || "N/A"}

Estructura:
- Tipo: ${property.structureType || "No especificado"}
- Descripción: ${property.structureDescription || "N/A"}

Mampostería:
- Tipo: ${property.masonryType || "No especificado"}
- Descripción: ${property.masonryDescription || "N/A"}

Entrepisos:
- Tipo: ${property.floorType || "No especificado"}
- Descripción: ${property.floorDescription || "N/A"}

Revestimientos:
- Exterior: ${property.exteriorCoating || "No especificado"}
- Interior: ${property.interiorCoating || "No especificado"}
- Descripción: ${property.coatingDescription || "N/A"}

Carpintería (Puertas y Ventanas):
- Tipo: ${property.carpentryType || "No especificado"}
- Descripción: ${property.carpentryDescription || "N/A"}

Cerrajería:
- Tipo: ${property.locksmithType || "No especificado"}
- Descripción: ${property.locksmithDescription || "N/A"}

Vidriería:
- Tipo: ${property.glazingType || "No especificado"}
- Descripción: ${property.glazingDescription || "N/A"}

Instalaciones Hidrosanitarias:
- Tipo: ${property.plumbingType || "No especificado"}
- Descripción: ${property.plumbingDescription || "N/A"}

Instalaciones Eléctricas:
- Tipo: ${property.electricalType || "No especificado"}
- Capacidad: ${property.electricalCapacity || "No especificado"}
- Descripción: ${property.electricalDescription || "N/A"}

ESTADO DE ELEMENTOS ESPECÍFICOS (SBS 3.3.4):
- Techo: ${property.roofCondition || "No evaluado"}
- Cerramiento/Cerca: ${property.fenceCondition || "No evaluado"}
- Cielo Raso: ${property.ceilingCondition || "No evaluado"}
- Escaleras: ${property.stairsCondition || "No evaluado"}

MANTENIMIENTO (SBS 3.3.5):
- Registros de Mantenimiento: ${property.hasMaintenanceLogs ? "Sí" : "No"}
${property.maintenanceNotes ? `- Notas: ${property.maintenanceNotes}` : ""}

MATERIALES DE CONSTRUCCIÓN (Compatibilidad):
- Material de Techo: ${property.roofMaterial || "N/A"}
- Material de Paredes: ${property.wallMaterial || "N/A"}
- Material de Pisos: ${property.floorMaterial || "N/A"}

${property.amenities && property.amenities.length > 0 ? `AMENIDADES: ${property.amenities.join(", ")}` : ""}

${
  riskAssessment && riskAssessment.detectedIssues.length > 0
    ? `PATOLOGÍAS CONSTRUCTIVAS DETECTADAS:
${riskAssessment.detectedIssues.join(", ")}
- Grietas Estructurales: ${riskAssessment.hasStructuralCracks ? "Sí" : "No"}
- Asentamientos: ${riskAssessment.hasSettlement ? "Sí" : "No"}
- Humedad: ${riskAssessment.hasHumidity ? "Sí" : "No"}
- Corrosión: ${riskAssessment.hasCorrosion ? "Sí" : "No"}
- Problemas de Cimentación: ${riskAssessment.hasFoundationIssues ? "Sí" : "No"}
- Daños en Techo: ${riskAssessment.hasRoofDamage ? "Sí" : "No"}
`
    : ""
}

INSTRUCCIONES:
Escribe una descripción técnica detallada de la propiedad (3-4 párrafos), incluyendo:
1. Características físicas, dimensiones y características del terreno
2. Materiales de construcción, calidad e integridad estructural (usar especificaciones técnicas detalladas)
3. Estado actual de conservación y deficiencias (mencionar patologías específicas si existen)
4. Distribución, funcionalidad y utilización del espacio
5. Amenidades, características especiales y elementos que agregan valor
6. Cumplimiento con regulaciones de zonificación y códigos de construcción
7. Consideraciones relacionadas con la edad y necesidades de mantenimiento
8. Cualquier problema estructural o preocupación que afecte la valoración

IMPORTANTE - CUMPLIMIENTO ESTRICTO SBS (Anexo 1, Sección 3.2.5):
- Usa ÚNICAMENTE los datos estructurados proporcionados. NO inventes especificaciones técnicas.
- Si un dato técnico crítico no está disponible, DECLARA EXPLÍCITAMENTE esta limitación como "CONDICIÓN LIMITANTE".
- Ejemplo: "CONDICIÓN LIMITANTE: No se realizaron pruebas destructivas de materiales, por lo que la evaluación estructural se basa en inspección visual."
- Todos los valores monetarios mencionados en el texto deben estar REDONDEADOS AL DÓLAR MÁS CERCANO, SIN CENTAVOS (Numeral 3.5.6).
- Si no se proporcionó documentación legal (escrituras), menciona explícitamente: "CONDICIÓN LIMITANTE: Las áreas reportadas no han sido verificadas contra escrituras públicas."
- Cumple estrictamente con las normativas de la Superintendencia de Bancos y Seguros (SBS) de Ecuador.

Escribe en español, tono profesional, adecuado para documentación bancaria. Sé minucioso y analítico.`;


      // ========== GENERATE VALUE JUSTIFICATION ==========
      const comps = valuation.market.comparables;
      const costD = valuation.cost;
      const dep = costD.depreciation;
      const pct = (n: number) => `${n.toFixed(3)}`;
      const justificationPrompt = `You are a professional real estate appraiser writing for a bank valuation report in Ecuador (complying with Superintendencia de Bancos regulations).

Propiedad: ${property.address}, ${property.city}
Tipo de Propiedad: ${property.type}
${property.valuationRequest?.valuationObject ? `Objeto del Avalúo: ${property.valuationRequest.valuationObject}` : ""}
Área Construida: ${property.builtArea || "N/A"} m²
Área de Terreno: ${property.landArea || "N/A"} m²
Año de Construcción: ${property.yearBuilt || "N/A"}
Estado de Conservación: ${property.conservationState || "No especificado"}

RESULTADOS DE LA VALORACIÓN (TODOS LOS VALORES REDONDEADOS AL DÓLAR):
- Enfoque de Mercado (Homologación): ${usd(marketValue)} — peso ${input.weights.market} %
- Enfoque de Costo (Reposición depreciada): ${usd(costValue)} — peso ${input.weights.cost} %
- Enfoque de Renta (Capitalización directa): ${usd(incomeValue)} — peso ${input.weights.income} %
${cadastralValue ? `- Valor Catastral: ${usd(cadastralValue)}` : ""}
- Valor Final del Avalúo (promedio ponderado definido por el perito): ${usd(finalValue)}
- Valor de Realización (${input.realizationPercent} % del valor de mercado): ${usd(realizationValue)}

ENFOQUE DE MERCADO — HOMOLOGACIÓN (${valuation.market.count} comparables incluidos):
${
  comps.length
    ? comps
        .map(
          (c, i) => `Comparable ${i + 1}${c.included === false ? " (EXCLUIDO del cálculo)" : ""}: ${c.address}
  Precio ${usd(c.price)}, ${c.area} m², ${usd(c.pricePerM2)}/m²
  Factores: negociación ${pct(c.negotiationFactor)}, ubicación ${pct(c.locationAdjustment)}, superficie ${pct(c.sizeAdjustment)}, edad ${pct(c.ageAdjustment)}, calidad ${pct(c.qualityAdjustment)}, otros ${pct(c.otherAdjustment)} → factor total ${pct(c.totalFactor)}
  Precio homologado: ${usd(c.homologatedPricePerM2)}/m²`,
        )
        .join("\n")
    : "No se registraron comparables."
}
${
  valuation.market.count
    ? `Media homologada: ${usd(valuation.market.meanPricePerM2)}/m²; mediana ${usd(valuation.market.medianPricePerM2)}/m²; coeficiente de variación ${((valuation.market.coefficientOfVariation ?? 0) * 100).toFixed(1)} %.
Valor indicado = media × ${valuation.subjectArea ?? "N/A"} m² (${property.type === "LAND" ? "área de terreno" : "área construida"}) = ${usd(marketValue)}.`
    : ""
}

ENFOQUE DE COSTO:
- Terreno: ${property.landArea || 0} m² × ${usd(valuation.landRate?.valuePerM2)}/m² = ${usd(costD.landValue)} (fuente: ${valuation.landRate ? `${valuation.landRate.label}; ${valuation.landRate.source}` : "no aplicada"})
- Construcción nueva: ${property.builtArea || 0} m² × ${usd(valuation.constructionRate?.valuePerM2)}/m² = ${usd(costD.replacementCostNew)} (calidad ${input.constructionQuality ? QUALITY_LABELS[input.constructionQuality] : "no indicada"}; fuente: ${valuation.constructionRate ? `${valuation.constructionRate.label}; ${valuation.constructionRate.source}` : "no aplicada"})
- Depreciación (${input.depreciationMethod}): ${dep ? `${dep.depreciationPercent.toFixed(2)} %` : "N/A"} = -${usd(costD.depreciationAmount)}; edad ${valuation.chronologicalAge} años, vida útil ${valuation.totalUsefulLife} años, valor residual ${input.residualValuePercent} %
- Obras adicionales depreciadas: ${usd(costD.additionalWorksValue)}
- Total enfoque de costo: ${usd(costValue)}

${
  valuation.income
    ? `ENFOQUE DE RENTA:
- Renta mensual: ${usd(input.income!.monthlyRent)}; ingreso bruto potencial anual ${usd(valuation.income.potentialGrossIncome)}
- Vacancia y morosidad ${input.income!.vacancyPercent} %: -${usd(valuation.income.vacancyLoss)}
- Gastos operativos ${input.income!.operatingExpensesPercent} %: -${usd(valuation.income.operatingExpenses)}
- Ingreso neto operativo: ${usd(valuation.income.netOperatingIncome)}; tasa de capitalización ${input.income!.capitalizationRate} %
- Valor por capitalización: ${usd(valuation.income.value)}`
    : "ENFOQUE DE RENTA: no aplicado."
}

JUSTIFICACIÓN DE LA CONCILIACIÓN ESCRITA POR EL PERITO (es su criterio profesional: desarróllala, no la contradigas ni cambies los pesos):
"""${input.reconciliationNotes}"""

ADVERTENCIAS DEL CÁLCULO (decláralas como CONDICIÓN LIMITANTE cuando corresponda):
${valuation.warnings.length ? valuation.warnings.map((w) => `- ${w}`).join("\n") : "- Ninguna"}

INSTRUCCIONES:
Escribe una justificación de 4-6 párrafos que explique:
1. El análisis de los comparables, los factores de homologación aplicados y la dispersión de la muestra.
2. El enfoque de costo: fuentes de los valores unitarios, depreciación y obras adicionales.
3. ${valuation.income ? "El enfoque de renta y la razonabilidad de la tasa de capitalización." : "Por qué no se aplicó el enfoque de renta."}
4. La conciliación: por qué el perito asignó esos pesos, basándote en su justificación.
5. El valor de realización y los factores de riesgo que afectan la liquidez.
6. Nivel de confianza y condiciones limitantes.

IMPORTANTE - CUMPLIMIENTO ESTRICTO SBS (Anexo 1, Sección 3.2.5 y Numeral 3.5.6):
- Usa ÚNICAMENTE las cifras dadas arriba; NO inventes ni recalcules valores.
- Todos los valores monetarios deben estar REDONDEADOS AL DÓLAR, SIN CENTAVOS.
- Usa "SUPUESTO:" y "CONDICIÓN LIMITANTE:" para declarar supuestos y limitaciones.

Escribe en español, tono profesional, adecuado para documentación bancaria.`;

      // Las tres redacciones son independientes entre sí: se piden en paralelo.
      const [
        { text: environmentDescription },
        { text: technicalDescription },
        { text: valueJustification },
      ] = await Promise.all([
        generateText({ model: reportModel, prompt: environmentPrompt }),
        generateText({ model: reportModel, prompt: technicalPrompt }),
        generateText({ model: reportModel, prompt: justificationPrompt }),
      ]);

      const documentHash = computeDocumentHash({
        propertyId: property.id,
        marketValue,
        costValue,
        incomeValue,
        cadastralValue,
        realizationValue,
        finalValue,
        environmentDescription,
        technicalDescription,
        valueJustification,
        parametersSnapshot,
      });

      // Update report
      const updatedReport = await db.valuationReport.update({
        where: { id: report.id },
        data: {
          status: "DRAFT",
          valuationObject: toValuationObject(
            property.valuationRequest?.valuationObject,
          ),
          marketValue,
          costValue,
          incomeValue,
          cadastralValue,
          realizationValue,
          finalValue,
          marketWeight: input.weights.market,
          costWeight: input.weights.cost,
          incomeWeight: input.weights.income,
          realizationPercent: input.realizationPercent,
          reconciliationNotes: input.reconciliationNotes,
          constructionQuality: input.constructionQuality,
          landValue: costD.landValue,
          constructionCost: costD.constructionValue,
          additionalWorksCost: costD.additionalWorksValue,
          depreciationAmount: costD.depreciationAmount,
          depreciationMethod: input.depreciationMethod,
          totalUsefulLife: valuation.totalUsefulLife,
          remainingUsefulLife: dep
            ? Math.round(dep.remainingUsefulLife)
            : null,
          chronologicalAge: valuation.chronologicalAge,
          estimatedMonthlyRent: input.income?.monthlyRent,
          annualGrossIncome: valuation.income?.potentialGrossIncome,
          operatingExpenses: valuation.income?.operatingExpenses,
          annualNetIncome: valuation.income?.netOperatingIncome,
          capitalizationRate: input.income?.capitalizationRate,
          parametersSnapshot,
          environmentDescription,
          technicalDescription,
          valueJustification,
          documentHash,
          generatedAt: new Date(),
        },
      });

      // Create audit log
      await db.auditLog.create({
        data: {
          userId,
          action: "REPORT_GENERATED",
          entity: "ValuationReport",
          entityId: report.id,
          propertyId: input.propertyId,
          reportId: report.id,
          metadata: JSON.stringify({
            finalValue,
            weights: input.weights,
            depreciationMethod: input.depreciationMethod,
            comparablesUsed: valuation.market.count,
            version: report.version,
            previousVersionId: report.previousVersionId,
            templateId: report.templateId,
          }),
        },
      });

      return updatedReport;
    } catch (error) {
      console.error("🚨 ERROR FATAL AL GENERAR REPORTE CON IA:", error);
      // Antes el informe quedaba como DRAFT vacío y parecía válido. Se elimina
      // el registro incompleto y se deja constancia en la bitácora.
      await db.valuationReport.delete({ where: { id: report.id } });
      await db.auditLog.create({
        data: {
          userId,
          action: "REPORT_GENERATION_FAILED",
          entity: "ValuationReport",
          entityId: report.id,
          propertyId: input.propertyId,
          metadata: JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
          }),
        },
      });

      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: `Failed to generate report: ${error instanceof Error ? error.message : "Unknown error"}`,
      });
    }
  });

export const getReport = protectedProcedure
  .input(
    z.object({
      reportId: z.number(),
    }),
  )
  .query(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const report = await db.valuationReport.findUnique({
      where: { id: input.reportId },
      include: {
        property: {
          include: {
            photos: true,
            comparables: true,
          },
        },
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
    });

    if (!report) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Report not found",
      });
    }

    // Verify access
    if (report.userId !== userId && !isReviewer(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
    }

    report.property.photos = await withSignedPhotoUrls(report.property.photos);

    return report;
  });

export const getReports = protectedProcedure
  .input(
    z.object({
      status: z
        .enum([
          "GENERATING",
          "DRAFT",
          "PENDING_APPROVAL", //
          "APPROVED",
          "REJECTED",
        ])
        .optional(),
      limit: z.number().default(20),
      offset: z.number().default(0),
    }),
  )
  .query(async ({ input, ctx }) => {
    const userId = ctx.user.id;

    const where: Prisma.ValuationReportWhereInput = {
      userId,
      ...(input.status ? { status: input.status } : {}),
    };

    const [reports, total] = await Promise.all([
      db.valuationReport.findMany({
        where,
        include: {
          property: {
            select: {
              id: true,
              address: true,
              city: true,
              type: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: input.limit,
        skip: input.offset,
      }),
      db.valuationReport.count({ where }),
    ]);

    return { reports, total };
  });

// 🚨 NUEVA FUNCIÓN PARA EL FLUJO DE APROBACIÓN
const narrativeText = z.string().trim().min(50, "Cada texto debe tener al menos 50 caracteres.").max(20000);

/**
 * El perito corrige los textos que redactó la IA antes de enviarlos a
 * revisión. Solo el autor, y solo en borrador o rechazado. Se recalcula el
 * hash, se descarta el PDF de trabajo anterior y se deja constancia.
 */
export const updateReportTexts = protectedProcedure
  .input(
    z.object({
      reportId: z.number(),
      environmentDescription: narrativeText,
      technicalDescription: narrativeText,
      valueJustification: narrativeText,
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const report = await db.valuationReport.findUnique({ where: { id: input.reportId } });
    if (!report) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
    }
    if (report.userId !== ctx.user.id) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Solo el perito autor puede editar los textos del informe.",
      });
    }
    if (report.status !== "DRAFT" && report.status !== "REJECTED") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Solo se pueden editar los textos de un informe en borrador o rechazado.",
      });
    }

    const fields = ["environmentDescription", "technicalDescription", "valueJustification"] as const;
    const changed = fields.filter((f) => (report[f] ?? "") !== input[f]);
    if (!changed.length) return report;

    const documentHash = computeDocumentHash({ ...report, ...input });
    const now = new Date();
    const result = await db.valuationReport.updateMany({
      where: { id: report.id, status: report.status },
      data: {
        environmentDescription: input.environmentDescription,
        technicalDescription: input.technicalDescription,
        valueJustification: input.valueJustification,
        documentHash,
        textsEditedAt: now,
        // La revisión declarada antes de esta edición deja de valer.
        textsReviewedAt: null,
        pdfKey: null,
      },
    });
    if (result.count === 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "El informe cambió de estado mientras tanto. Recarga la página.",
      });
    }

    await db.auditLog.create({
      data: {
        userId: ctx.user.id,
        action: "REPORT_TEXTS_EDITED",
        entity: "ValuationReport",
        entityId: report.id,
        reportId: report.id,
        propertyId: report.propertyId,
        changes: JSON.stringify(
          Object.fromEntries(
            changed.map((f) => [
              f,
              // Se conserva el texto anterior (p. ej. el original de la IA)
              // como evidencia de lo que el perito corrigió.
              { before: report[f] ?? "", afterLength: input[f].length },
            ]),
          ),
        ),
        metadata: JSON.stringify({ previousHash: report.documentHash, documentHash }),
      },
    });

    return db.valuationReport.findUniqueOrThrow({ where: { id: report.id } });
  });

export const updateReportStatus = protectedProcedure
  .input(
    z.object({
      reportId: z.number(),
      status: z.enum(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"]),
      rejectionReason: z.string().max(5000).optional().nullable(),
      /** Obligatorias al enviar a revisión. */
      declarations: z
        .object({ textsReviewed: z.boolean(), independence: z.boolean() })
        .optional(),
    }),
  )
  .mutation(async ({ input, ctx }) => {
    const report = await db.valuationReport.findUnique({
      where: { id: input.reportId },
      select: { id: true, userId: true, status: true, propertyId: true },
    });

    if (!report) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
    }

    const check = checkReportTransition({
      actor: ctx.user,
      authorId: report.userId,
      from: report.status,
      to: input.status,
      rejectionReason: input.rejectionReason,
    });
    if (!check.ok) {
      throw new TRPCError({ code: check.code, message: check.message });
    }

    if (input.status === "APPROVED") {
      return approveAndSeal(report.id, ctx.user.id);
    }
    if (input.status === "PENDING_APPROVAL") {
      const issues = submissionIssues(input.declarations);
      if (issues.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: issues.join(" ") });
      }
      // Una revisión preparada sobre una versión que ya fue reemplazada quedó
      // desactualizada: hay que generarla de nuevo sobre la vigente.
      const full = await db.valuationReport.findUniqueOrThrow({
        where: { id: report.id },
        select: { version: true },
      });
      const newer = await db.valuationReport.findFirst({
        where: {
          propertyId: report.propertyId,
          status: "APPROVED",
          supersededAt: null,
          version: { gte: full.version },
          id: { not: report.id },
        },
        select: { id: true, version: true },
      });
      if (newer) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Este informe quedó desactualizado: ya se aprobó el informe N.º ${newer.id} (versión ${newer.version}). Genera una nueva versión a partir de él.`,
        });
      }
    }

    const now = new Date();
    const data: Prisma.ValuationReportUpdateInput = { status: input.status };
    if (input.status === "REJECTED") {
      data.rejectedAt = now;
      data.rejectionReason = input.rejectionReason!.trim();
    } else if (input.status === "PENDING_APPROVAL") {
      // Al reenviar se conserva el último motivo de rechazo como historial en
      // la bitácora, pero se limpia del informe.
      data.rejectionReason = null;
      data.submittedAt = now;
      data.textsReviewedAt = now;
      data.independenceDeclaredAt = now;
    }

    // Actualización condicionada al estado leído para evitar carreras entre
    // dos revisores que actúan a la vez.
    const result = await db.valuationReport.updateMany({
      where: { id: report.id, status: report.status },
      data: data as Prisma.ValuationReportUpdateManyMutationInput,
    });
    if (result.count === 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "El informe cambió de estado mientras tanto. Recarga la página.",
      });
    }

    await db.auditLog.create({
      data: {
        userId: ctx.user.id,
        action: `REPORT_${input.status}`,
        entity: "ValuationReport",
        entityId: report.id,
        reportId: report.id,
        propertyId: report.propertyId,
        changes: JSON.stringify({ from: report.status, to: input.status }),
        metadata: JSON.stringify({
          reason: input.rejectionReason ?? null,
          declarations: input.status === "PENDING_APPROVAL" ? input.declarations : undefined,
        }),
      },
    });

    return db.valuationReport.findUniqueOrThrow({ where: { id: report.id } });
  });
/**
 * Aprobación con sello: genera el PDF definitivo (con código de verificación y
 * QR), lo guarda y registra su SHA-256. Si es una revisión, la versión
 * anterior queda marcada como reemplazada. Todo o nada: si otro revisor actuó
 * a la vez, se descarta el PDF generado.
 */
async function approveAndSeal(reportId: number, approverId: number) {
  const report = await loadReportForPdf(reportId);
  if (!report) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
  }
  const approver = await db.user.findUniqueOrThrow({
    where: { id: approverId },
    select: { name: true, professionalTitle: true, professionalRegistry: true },
  });

  // Otra revisión de la misma propiedad pudo aprobarse mientras tanto.
  const newer = await db.valuationReport.findFirst({
    where: {
      propertyId: report.propertyId,
      status: "APPROVED",
      supersededAt: null,
      version: { gte: report.version },
      id: { not: report.id },
    },
    select: { id: true, version: true },
  });
  if (newer) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `Ya se aprobó el informe N.º ${newer.id} (versión ${newer.version}) para esta propiedad. Genera una nueva revisión a partir de él.`,
    });
  }

  const approvedAt = new Date();
  const validityMonths =
    (report.templateSnapshot as { validityMonths?: number } | null)?.validityMonths ??
    DEFAULT_VALIDITY_MONTHS;
  const validUntil = computeValidUntil(approvedAt, validityMonths);
  const verificationCode = generateVerificationCode();
  const approverName = [approver.professionalTitle, approver.name]
    .filter(Boolean)
    .join(" ")
    .concat(approver.professionalRegistry ? ` (Reg. ${approver.professionalRegistry})` : "");

  let pdf: Buffer;
  try {
    pdf = await renderReportPdf(
      { ...report, status: "APPROVED", approvedAt, validUntil },
      {
        verificationCode,
        verifyUrl: verifyUrl(env.BASE_URL, verificationCode),
        approverName,
        approvedAt,
      },
    );
  } catch (error) {
    console.error("Error generando el PDF sellado:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "No se pudo generar el PDF definitivo; el informe sigue pendiente.",
    });
  }
  const sealedPdfHash = sha256Hex(pdf);
  const sealedPdfKey = `reports/report-${report.id}-v${report.version}-sealed-${verificationCode}.pdf`;
  await putObject(sealedPdfKey, pdf, "application/pdf");

  try {
    await db.$transaction(async (tx) => {
      const result = await tx.valuationReport.updateMany({
        where: { id: report.id, status: "PENDING_APPROVAL" },
        data: {
          status: "APPROVED",
          approvedAt,
          approvedBy: approverId,
          validUntil,
          rejectedAt: null,
          rejectionReason: null,
          verificationCode,
          sealedPdfKey,
          sealedPdfHash,
        },
      });
      if (result.count === 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "El informe cambió de estado mientras tanto. Recarga la página.",
        });
      }
      if (report.previousVersionId) {
        await tx.valuationReport.updateMany({
          where: { id: report.previousVersionId, supersededAt: null },
          data: { supersededAt: approvedAt },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: approverId,
          action: "REPORT_APPROVED",
          entity: "ValuationReport",
          entityId: report.id,
          reportId: report.id,
          propertyId: report.propertyId,
          changes: JSON.stringify({ from: "PENDING_APPROVAL", to: "APPROVED" }),
          metadata: JSON.stringify({
            verificationCode,
            sealedPdfHash,
            version: report.version,
            supersedes: report.previousVersionId,
          }),
        },
      });
    });
  } catch (error) {
    await deleteObject(sealedPdfKey).catch(() => undefined);
    throw error;
  }

  return db.valuationReport.findUniqueOrThrow({ where: { id: report.id } });
}

/** URL para subir el PDF sellado ya firmado electrónicamente (FirmaEC u otra). */
export const requestSignedPdfUpload = protectedProcedure
  .input(z.object({ reportId: z.number() }))
  .mutation(async ({ input, ctx }) => {
    const report = await db.valuationReport.findUnique({
      where: { id: input.reportId },
      select: { id: true, userId: true, status: true, sealedPdfKey: true },
    });
    if (!report) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
    }
    if (report.userId !== ctx.user.id) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Solo el perito autor puede subir el informe firmado.",
      });
    }
    if (report.status !== "APPROVED" || !report.sealedPdfKey) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Solo se firma un informe aprobado (descarga primero el PDF sellado).",
      });
    }
    const objectKey = `reports/report-${report.id}-signed-${Date.now()}.pdf`;
    return {
      objectKey,
      uploadUrl: await signedUploadUrl(objectKey, "application/pdf"),
    };
  });

const MAX_SIGNED_PDF_BYTES = 40 * 1024 * 1024;

export const confirmSignedPdf = protectedProcedure
  .input(z.object({ reportId: z.number(), objectKey: z.string() }))
  .mutation(async ({ input, ctx }) => {
    const report = await db.valuationReport.findUnique({
      where: { id: input.reportId },
      select: {
        id: true,
        userId: true,
        status: true,
        propertyId: true,
        sealedPdfKey: true,
        sealedPdfHash: true,
      },
    });
    if (!report) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
    }
    if (report.userId !== ctx.user.id) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Solo el perito autor puede subir el informe firmado.",
      });
    }
    if (report.status !== "APPROVED" || !report.sealedPdfKey) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "El informe no está aprobado." });
    }
    if (
      !input.objectKey.startsWith(`reports/report-${report.id}-signed-`) ||
      !input.objectKey.endsWith(".pdf") ||
      input.objectKey.includes("..")
    ) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Clave de archivo inválida" });
    }

    const reject = async (message: string) => {
      await deleteObject(input.objectKey).catch(() => undefined);
      throw new TRPCError({ code: "BAD_REQUEST", message });
    };

    let signed: Buffer;
    try {
      signed = await getObjectBuffer(input.objectKey);
    } catch {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "No se encontró el archivo subido.",
      });
    }
    if (signed.length > MAX_SIGNED_PDF_BYTES) {
      return reject("El archivo supera el tamaño máximo (40 MB).");
    }
    const sealed = await getObjectBuffer(report.sealedPdfKey);
    if (sha256Hex(sealed) !== report.sealedPdfHash) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "El documento sellado almacenado no coincide con su hash registrado.",
      });
    }
    const check = checkSignedPdf(sealed, signed);
    if (!check.ok) return reject(check.reason);

    const signedPdfHash = sha256Hex(signed);
    const signedAt = new Date();
    await db.valuationReport.update({
      where: { id: report.id },
      data: {
        signedPdfKey: input.objectKey,
        signedPdfHash,
        signedAt,
        signedById: ctx.user.id,
      },
    });
    await db.auditLog.create({
      data: {
        userId: ctx.user.id,
        action: "REPORT_SIGNED_PDF_UPLOADED",
        entity: "ValuationReport",
        entityId: report.id,
        reportId: report.id,
        propertyId: report.propertyId,
        metadata: JSON.stringify({ signedPdfHash, bytes: signed.length }),
      },
    });
    return { signedPdfHash, signedAt };
  });

/** Historial de versiones de los informes de una propiedad. */
export const getReportVersions = protectedProcedure
  .input(z.object({ propertyId: z.number() }))
  .query(async ({ input, ctx }) => {
    const property = await db.property.findUnique({
      where: { id: input.propertyId },
      select: { userId: true },
    });
    if (!property || (property.userId !== ctx.user.id && !isReviewer(ctx.user))) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
    }
    return db.valuationReport.findMany({
      where: { propertyId: input.propertyId },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        version: true,
        status: true,
        finalValue: true,
        createdAt: true,
        approvedAt: true,
        supersededAt: true,
        revisionReason: true,
        verificationCode: true,
        signedAt: true,
        previousVersionId: true,
        template: { select: { name: true } },
      },
    });
  });

// 4. Bandeja de entrada para Supervisores y Administradores
export const getPendingReviews = roleProcedure("ADMIN", "SUPERVISOR")
  .query(async ({ ctx }) => {
    // Pendientes de toda la empresa, excepto los propios (no se auto-aprueban).
    return db.valuationReport.findMany({
      where: { status: "PENDING_APPROVAL", userId: { not: ctx.user.id } },
      include: {
        property: {
          select: {
            id: true,
            address: true,
            city: true,
            type: true,
            status: true,
          },
        },
        user: {
          select: {
            name: true,
            email: true,
          },
        },
      },
      // Los más antiguos primero, según la fecha de envío a revisión.
      orderBy: [{ submittedAt: { sort: "asc", nulls: "first" } }, { updatedAt: "asc" }],
    });
  });
