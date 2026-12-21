-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "postgis";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('APPRAISER', 'SUPERVISOR', 'ADMIN');

-- CreateEnum
CREATE TYPE "PropertyType" AS ENUM ('HOUSE', 'APARTMENT', 'COMMERCIAL', 'LAND', 'INDUSTRIAL');

-- CreateEnum
CREATE TYPE "PropertyStatus" AS ENUM ('DRAFT', 'IN_PROGRESS', 'PENDING_REVIEW', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ConservationState" AS ENUM ('EXCELLENT', 'GOOD', 'REGULAR', 'POOR', 'VERY_POOR');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('GENERATING', 'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RoadType" AS ENUM ('ASPHALT', 'CONCRETE', 'PAVING_STONES', 'DIRT', 'GRAVEL');

-- CreateEnum
CREATE TYPE "UrbanConsolidation" AS ENUM ('CONSOLIDATED', 'IN_CONSOLIDATION', 'INCIPIENT', 'RURAL');

-- CreateEnum
CREATE TYPE "LandUseType" AS ENUM ('RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'INDUSTRIAL', 'AGRICULTURAL', 'INSTITUTIONAL');

-- CreateEnum
CREATE TYPE "PopulationDensity" AS ENUM ('HIGH', 'MEDIUM', 'LOW', 'VERY_LOW');

-- CreateEnum
CREATE TYPE "FoundationType" AS ENUM ('ISOLATED_FOOTINGS', 'CONTINUOUS_FOOTINGS', 'SLAB_ON_GRADE', 'PILES', 'DEEP_FOUNDATION', 'NONE');

-- CreateEnum
CREATE TYPE "StructureType" AS ENUM ('REINFORCED_CONCRETE', 'STEEL', 'WOOD', 'MASONRY', 'MIXED', 'NONE');

-- CreateEnum
CREATE TYPE "MasonryType" AS ENUM ('BRICK', 'CONCRETE_BLOCK', 'ADOBE', 'BAHAREQUE', 'PREFABRICATED_PANELS', 'NONE');

-- CreateEnum
CREATE TYPE "FloorType" AS ENUM ('REINFORCED_CONCRETE_SLAB', 'STEEL_BEAMS', 'WOOD_JOISTS', 'NONE');

-- CreateEnum
CREATE TYPE "CoatingType" AS ENUM ('CERAMIC', 'PORCELAIN', 'NATURAL_STONE', 'PAINT', 'PLASTER', 'STUCCO', 'WALLPAPER', 'WOOD_PANELING', 'NONE');

-- CreateEnum
CREATE TYPE "CarpentryType" AS ENUM ('WOOD', 'ALUMINUM', 'PVC', 'METAL', 'NONE');

-- CreateEnum
CREATE TYPE "GlazingType" AS ENUM ('CLEAR_GLASS', 'TEMPERED_GLASS', 'LAMINATED_GLASS', 'DOUBLE_GLAZED', 'NONE');

-- CreateEnum
CREATE TYPE "PlumbingType" AS ENUM ('PVC', 'COPPER', 'GALVANIZED_STEEL', 'PEX', 'NONE');

-- CreateEnum
CREATE TYPE "ElectricalType" AS ENUM ('CONDUIT', 'ARMORED_CABLE', 'NON_METALLIC_CABLE', 'EXPOSED', 'NONE');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ValuationPurpose" AS ENUM ('MORTGAGE_LOAN', 'PURCHASE_SALE', 'INSURANCE', 'LEGAL_LITIGATION', 'INHERITANCE', 'ASSET_VALUATION', 'OTHER');

-- CreateEnum
CREATE TYPE "PropertyRegime" AS ENUM ('PRIVATE', 'PUBLIC', 'COMMUNAL', 'HORIZONTAL_PROPERTY');

-- CreateEnum
CREATE TYPE "SocioeconomicLevel" AS ENUM ('HIGH', 'MEDIUM_HIGH', 'MEDIUM', 'MEDIUM_LOW', 'LOW');

-- CreateEnum
CREATE TYPE "ConstructionQuality" AS ENUM ('ECONOMIC', 'STANDARD', 'GOOD', 'LUXURY');

-- CreateEnum
CREATE TYPE "ComparableSourceType" AS ENUM ('OFFER', 'SALE', 'APPRAISAL');

-- CreateEnum
CREATE TYPE "ValuationObject" AS ENUM ('MARKET_VALUE', 'LIQUIDATION_VALUE', 'RESCUE_VALUE', 'SCRAP_VALUE');

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateTable
CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'APPRAISER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "professionalTitle" TEXT,
    "professionalRegistry" TEXT,
    "identification" TEXT,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportTemplate" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" "ValuationPurpose",
    "institution" TEXT,
    "scopeText" TEXT NOT NULL,
    "limitingConditions" TEXT NOT NULL,
    "certificationText" TEXT NOT NULL,
    "footerText" TEXT,
    "validityMonths" INTEGER NOT NULL DEFAULT 12,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ValuationRequest" (
    "id" SERIAL NOT NULL,
    "financialInstitution" TEXT,
    "branchOffice" TEXT,
    "creditOfficer" TEXT,
    "clientName" TEXT,
    "clientId" TEXT,
    "clientPhone" TEXT,
    "clientEmail" TEXT,
    "legalOwnerName" TEXT,
    "legalOwnerId" TEXT,
    "purpose" "ValuationPurpose" NOT NULL,
    "purposeDescription" TEXT,
    "valuationObject" TEXT,
    "requestedLoanAmount" DOUBLE PRECISION,
    "loanTerm" INTEGER,
    "requestDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requiredDate" TIMESTAMP(3),
    "dataConsentGiven" BOOLEAN NOT NULL DEFAULT false,
    "dataConsentAt" TIMESTAMP(3),
    "dataConsentBy" TEXT,
    "dataConsentMethod" TEXT,
    "dataConsentVersion" TEXT,
    "propertyId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ValuationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Property" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "zipCode" TEXT,
    "type" "PropertyType" NOT NULL,
    "status" "PropertyStatus" NOT NULL DEFAULT 'DRAFT',
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "northBoundaryLength" DOUBLE PRECISION,
    "northBoundaryAdjacent" TEXT,
    "southBoundaryLength" DOUBLE PRECISION,
    "southBoundaryAdjacent" TEXT,
    "eastBoundaryLength" DOUBLE PRECISION,
    "eastBoundaryAdjacent" TEXT,
    "westBoundaryLength" DOUBLE PRECISION,
    "westBoundaryAdjacent" TEXT,
    "landArea" DOUBLE PRECISION,
    "builtArea" DOUBLE PRECISION,
    "areaAccordingToDeed" DOUBLE PRECISION,
    "areaOnSite" DOUBLE PRECISION,
    "bedrooms" INTEGER,
    "bathrooms" INTEGER,
    "floors" INTEGER,
    "yearBuilt" INTEGER,
    "frontageWidth" DOUBLE PRECISION,
    "topography" TEXT,
    "occupancyStatus" TEXT,
    "zoning" TEXT,
    "parking" INTEGER,
    "amenities" TEXT[],
    "zoneClassification" "LandUseType",
    "urbanConsolidation" "UrbanConsolidation",
    "populationDensity" "PopulationDensity",
    "roadType" "RoadType",
    "roadCondition" TEXT,
    "sidewalkAvailable" BOOLEAN NOT NULL DEFAULT false,
    "hasPotableWater" BOOLEAN NOT NULL DEFAULT false,
    "hasStormDrainage" BOOLEAN NOT NULL DEFAULT false,
    "hasSanitarySewer" BOOLEAN NOT NULL DEFAULT false,
    "hasElectricityAerial" BOOLEAN NOT NULL DEFAULT false,
    "hasElectricityUnderground" BOOLEAN NOT NULL DEFAULT false,
    "hasTelephone" BOOLEAN NOT NULL DEFAULT false,
    "hasInternet" BOOLEAN NOT NULL DEFAULT false,
    "hasStreetLighting" BOOLEAN NOT NULL DEFAULT false,
    "hasGarbageCollection" BOOLEAN NOT NULL DEFAULT false,
    "foundationType" "FoundationType",
    "foundationDescription" TEXT,
    "structureType" "StructureType",
    "structureDescription" TEXT,
    "masonryType" "MasonryType",
    "masonryDescription" TEXT,
    "floorType" "FloorType",
    "floorDescription" TEXT,
    "exteriorCoating" "CoatingType",
    "interiorCoating" "CoatingType",
    "coatingDescription" TEXT,
    "carpentryType" "CarpentryType",
    "carpentryDescription" TEXT,
    "locksmithType" TEXT,
    "locksmithDescription" TEXT,
    "glazingType" "GlazingType",
    "glazingDescription" TEXT,
    "plumbingType" "PlumbingType",
    "plumbingDescription" TEXT,
    "electricalType" "ElectricalType",
    "electricalDescription" TEXT,
    "electricalCapacity" TEXT,
    "roofMaterial" TEXT,
    "wallMaterial" TEXT,
    "floorMaterial" TEXT,
    "conservationState" "ConservationState",
    "legalOwner" TEXT,
    "cadastralNumber" TEXT,
    "registrationNumber" TEXT,
    "hasLiens" BOOLEAN NOT NULL DEFAULT false,
    "hasEncumbrances" BOOLEAN NOT NULL DEFAULT false,
    "registryCertificateNumber" TEXT,
    "registryCertificateDate" TIMESTAMP(3),
    "registryOffice" TEXT,
    "liensDetails" TEXT,
    "necSeismicZone" TEXT,
    "necSoilType" TEXT,
    "propertyRegime" "PropertyRegime",
    "inspectionDate" TIMESTAMP(3),
    "personPresentAtInspection" TEXT,
    "saturationIndex" DOUBLE PRECISION,
    "socioeconomicLevel" "SocioeconomicLevel",
    "cos" DOUBLE PRECISION,
    "cus" DOUBLE PRECISION,
    "easementsAndRestrictions" TEXT,
    "panoramicCharacteristics" TEXT,
    "rentableUnits" INTEGER,
    "aliquotPercentage" DOUBLE PRECISION,
    "roofCondition" TEXT,
    "fenceCondition" TEXT,
    "ceilingCondition" TEXT,
    "stairsCondition" TEXT,
    "numberOfFacades" INTEGER,
    "hasMaintenanceLogs" BOOLEAN NOT NULL DEFAULT false,
    "maintenanceNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Property_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PropertyPhoto" (
    "id" SERIAL NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "minioKey" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "caption" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "timestamp" TIMESTAMP(3),
    "deviceInfo" TEXT,
    "detectedIssues" TEXT[],
    "aiConfidence" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PropertyPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Comparable" (
    "id" SERIAL NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "sourceType" "ComparableSourceType" NOT NULL DEFAULT 'OFFER',
    "contactInfo" TEXT,
    "address" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "distance" DOUBLE PRECISION NOT NULL,
    "propertyType" "PropertyType",
    "price" DOUBLE PRECISION NOT NULL,
    "pricePerM2" DOUBLE PRECISION NOT NULL,
    "area" DOUBLE PRECISION NOT NULL,
    "landArea" DOUBLE PRECISION,
    "bedrooms" INTEGER,
    "bathrooms" INTEGER,
    "yearBuilt" INTEGER,
    "conservationState" "ConservationState",
    "negotiationFactor" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "locationAdjustment" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "sizeAdjustment" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "ageAdjustment" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "qualityAdjustment" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "otherAdjustment" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "adjustmentNotes" TEXT,
    "homologatedPricePerM2" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "adjustedPrice" DOUBLE PRECISION NOT NULL,
    "included" BOOLEAN NOT NULL DEFAULT true,
    "listingDate" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Comparable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConstructionCostRate" (
    "id" SERIAL NOT NULL,
    "propertyType" "PropertyType" NOT NULL,
    "quality" "ConstructionQuality" NOT NULL,
    "city" TEXT,
    "costPerM2" DOUBLE PRECISION NOT NULL,
    "source" TEXT NOT NULL,
    "notes" TEXT,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validTo" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConstructionCostRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LandValueZone" (
    "id" SERIAL NOT NULL,
    "city" TEXT NOT NULL,
    "sector" TEXT NOT NULL,
    "valuePerM2" DOUBLE PRECISION NOT NULL,
    "source" TEXT NOT NULL,
    "notes" TEXT,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validTo" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LandValueZone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ValuationReport" (
    "id" SERIAL NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'GENERATING',
    "valuationObject" "ValuationObject",
    "marketValue" DOUBLE PRECISION,
    "costValue" DOUBLE PRECISION,
    "incomeValue" DOUBLE PRECISION,
    "cadastralValue" DOUBLE PRECISION,
    "realizationValue" DOUBLE PRECISION,
    "finalValue" DOUBLE PRECISION,
    "marketWeight" DOUBLE PRECISION,
    "costWeight" DOUBLE PRECISION,
    "incomeWeight" DOUBLE PRECISION,
    "realizationPercent" DOUBLE PRECISION,
    "reconciliationNotes" TEXT,
    "constructionQuality" "ConstructionQuality",
    "landValue" DOUBLE PRECISION,
    "constructionCost" DOUBLE PRECISION,
    "additionalWorksCost" DOUBLE PRECISION,
    "depreciationAmount" DOUBLE PRECISION,
    "depreciationMethod" TEXT,
    "totalUsefulLife" INTEGER,
    "remainingUsefulLife" INTEGER,
    "chronologicalAge" INTEGER,
    "estimatedMonthlyRent" DOUBLE PRECISION,
    "annualGrossIncome" DOUBLE PRECISION,
    "operatingExpenses" DOUBLE PRECISION,
    "annualNetIncome" DOUBLE PRECISION,
    "capitalizationRate" DOUBLE PRECISION,
    "parametersSnapshot" JSONB,
    "environmentDescription" TEXT,
    "technicalDescription" TEXT,
    "valueJustification" TEXT,
    "templateId" INTEGER,
    "templateSnapshot" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "previousVersionId" INTEGER,
    "revisionReason" TEXT,
    "supersededAt" TIMESTAMP(3),
    "pdfUrl" TEXT,
    "pdfKey" TEXT,
    "documentHash" TEXT,
    "verificationCode" TEXT,
    "sealedPdfKey" TEXT,
    "sealedPdfHash" TEXT,
    "signedPdfKey" TEXT,
    "signedPdfHash" TEXT,
    "signedAt" TIMESTAMP(3),
    "signedById" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "textsReviewedAt" TIMESTAMP(3),
    "textsEditedAt" TIMESTAMP(3),
    "independenceDeclaredAt" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "generatedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedBy" INTEGER,
    "rejectedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ValuationReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RiskAssessment" (
    "id" SERIAL NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "floodRisk" "RiskLevel" NOT NULL DEFAULT 'NONE',
    "seismicRisk" "RiskLevel" NOT NULL DEFAULT 'NONE',
    "landslideRisk" "RiskLevel" NOT NULL DEFAULT 'NONE',
    "volcanicRisk" "RiskLevel" NOT NULL DEFAULT 'NONE',
    "tsunamiRisk" "RiskLevel" NOT NULL DEFAULT 'NONE',
    "hasPastIndustrialActivity" BOOLEAN NOT NULL DEFAULT false,
    "pastIndustrialActivityDetails" TEXT,
    "hasUndergroundTanks" BOOLEAN NOT NULL DEFAULT false,
    "undergroundTanksDetails" TEXT,
    "hasAsbestos" BOOLEAN NOT NULL DEFAULT false,
    "asbestosLocation" TEXT,
    "hasSoilContamination" BOOLEAN NOT NULL DEFAULT false,
    "soilContaminationDetails" TEXT,
    "nearProtectedArea" BOOLEAN NOT NULL DEFAULT false,
    "protectedAreaName" TEXT,
    "distanceToProtectedArea" DOUBLE PRECISION,
    "nearHighRiskZone" BOOLEAN NOT NULL DEFAULT false,
    "highRiskZoneType" TEXT,
    "distanceToHighRiskZone" DOUBLE PRECISION,
    "hasOtherEnvironmentalRisks" BOOLEAN NOT NULL DEFAULT false,
    "otherEnvironmentalRisksDetails" TEXT,
    "hasStructuralCracks" BOOLEAN NOT NULL DEFAULT false,
    "hasSettlement" BOOLEAN NOT NULL DEFAULT false,
    "hasHumidity" BOOLEAN NOT NULL DEFAULT false,
    "hasCorrosion" BOOLEAN NOT NULL DEFAULT false,
    "hasFoundationIssues" BOOLEAN NOT NULL DEFAULT false,
    "hasRoofDamage" BOOLEAN NOT NULL DEFAULT false,
    "detectedIssues" TEXT[],
    "overallRisk" "RiskLevel" NOT NULL DEFAULT 'NONE',
    "riskNotes" TEXT,
    "nearbyPOIs" TEXT[],
    "accessQuality" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RiskAssessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdditionalWork" (
    "id" SERIAL NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "area" DOUBLE PRECISION,
    "yearBuilt" INTEGER,
    "replacementCost" DOUBLE PRECISION NOT NULL,
    "depreciationPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "depreciatedValue" DOUBLE PRECISION NOT NULL,
    "conservationState" "ConservationState",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdditionalWork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" INTEGER NOT NULL,
    "changes" TEXT,
    "metadata" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "propertyId" INTEGER,
    "reportId" INTEGER,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InspectionAppointment" (
    "id" SERIAL NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "appraiserId" INTEGER NOT NULL,
    "createdById" INTEGER NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'SCHEDULED',
    "contactName" TEXT,
    "contactPhone" TEXT,
    "notes" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InspectionAppointment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginAttempt" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "ip" TEXT,
    "success" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "ValuationRequest_propertyId_key" ON "ValuationRequest"("propertyId");

-- CreateIndex
CREATE INDEX "ConstructionCostRate_propertyType_quality_city_idx" ON "ConstructionCostRate"("propertyType", "quality", "city");

-- CreateIndex
CREATE INDEX "LandValueZone_city_idx" ON "LandValueZone"("city");

-- CreateIndex
CREATE UNIQUE INDEX "ValuationReport_verificationCode_key" ON "ValuationReport"("verificationCode");

-- CreateIndex
CREATE INDEX "InspectionAppointment_appraiserId_scheduledAt_idx" ON "InspectionAppointment"("appraiserId", "scheduledAt");

-- CreateIndex
CREATE INDEX "InspectionAppointment_propertyId_idx" ON "InspectionAppointment"("propertyId");

-- CreateIndex
CREATE INDEX "LoginAttempt_email_createdAt_idx" ON "LoginAttempt"("email", "createdAt");

-- CreateIndex
CREATE INDEX "LoginAttempt_ip_createdAt_idx" ON "LoginAttempt"("ip", "createdAt");

-- AddForeignKey
ALTER TABLE "ReportTemplate" ADD CONSTRAINT "ReportTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValuationRequest" ADD CONSTRAINT "ValuationRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Property" ADD CONSTRAINT "Property_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PropertyPhoto" ADD CONSTRAINT "PropertyPhoto_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comparable" ADD CONSTRAINT "Comparable_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValuationReport" ADD CONSTRAINT "ValuationReport_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValuationReport" ADD CONSTRAINT "ValuationReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValuationReport" ADD CONSTRAINT "ValuationReport_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ReportTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValuationReport" ADD CONSTRAINT "ValuationReport_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "ValuationReport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiskAssessment" ADD CONSTRAINT "RiskAssessment_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdditionalWork" ADD CONSTRAINT "AdditionalWork_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ValuationReport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionAppointment" ADD CONSTRAINT "InspectionAppointment_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionAppointment" ADD CONSTRAINT "InspectionAppointment_appraiserId_fkey" FOREIGN KEY ("appraiserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionAppointment" ADD CONSTRAINT "InspectionAppointment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

