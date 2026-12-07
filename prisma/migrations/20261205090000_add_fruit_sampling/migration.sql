-- CreateEnum
CREATE TYPE "FruitSamplingTrigger" AS ENUM ('SCHEDULED', 'MANUAL');

-- CreateEnum
CREATE TYPE "FruitSamplingStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "FruitQualityAssessment" ADD COLUMN "evaluatedFruitsCount" INTEGER;

-- CreateTable
CREATE TABLE "FruitCameraProfile" (
    "id" TEXT NOT NULL,
    "cameraId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "palletType" TEXT NOT NULL DEFAULT 'standard_large',
    "corners" JSONB NOT NULL,
    "countIntervalMinutes" INTEGER NOT NULL DEFAULT 30,
    "qualityIntervalMinutes" INTEGER NOT NULL DEFAULT 60,
    "qualityEnabled" BOOLEAN NOT NULL DEFAULT true,
    "primaryForZone" BOOLEAN NOT NULL DEFAULT true,
    "zoneLabel" TEXT,
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "nextDueAt" TIMESTAMP(3),
    "lastScheduledAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastFailureAt" TIMESTAMP(3),
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FruitCameraProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FruitSamplingRun" (
    "id" TEXT NOT NULL,
    "cameraId" TEXT NOT NULL,
    "fieldId" TEXT,
    "marketId" TEXT,
    "boothId" TEXT,
    "trigger" "FruitSamplingTrigger" NOT NULL DEFAULT 'SCHEDULED',
    "status" "FruitSamplingStatus" NOT NULL DEFAULT 'QUEUED',
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "countIntervalMinutes" INTEGER NOT NULL,
    "qualityRequested" BOOLEAN NOT NULL DEFAULT false,
    "measurementMode" TEXT,
    "fruitCount" INTEGER,
    "processedFrames" INTEGER NOT NULL DEFAULT 0,
    "totalFruitObservations" INTEGER NOT NULL DEFAULT 0,
    "sizeStatistics" JSONB,
    "measurementRunId" TEXT,
    "qualityAssessmentId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FruitSamplingRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FruitCameraProfile_cameraId_key" ON "FruitCameraProfile"("cameraId");

-- CreateIndex
CREATE INDEX "FruitCameraProfile_enabled_nextDueAt_idx" ON "FruitCameraProfile"("enabled", "nextDueAt");

-- CreateIndex
CREATE UNIQUE INDEX "FruitSamplingRun_measurementRunId_key" ON "FruitSamplingRun"("measurementRunId");

-- CreateIndex
CREATE UNIQUE INDEX "FruitSamplingRun_qualityAssessmentId_key" ON "FruitSamplingRun"("qualityAssessmentId");

-- CreateIndex
CREATE INDEX "FruitSamplingRun_cameraId_scheduledFor_idx" ON "FruitSamplingRun"("cameraId", "scheduledFor");

-- CreateIndex
CREATE INDEX "FruitSamplingRun_status_scheduledFor_idx" ON "FruitSamplingRun"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "FruitSamplingRun_fieldId_scheduledFor_idx" ON "FruitSamplingRun"("fieldId", "scheduledFor");

-- CreateIndex
CREATE INDEX "FruitSamplingRun_marketId_scheduledFor_idx" ON "FruitSamplingRun"("marketId", "scheduledFor");

-- CreateIndex
CREATE INDEX "FruitSamplingRun_boothId_scheduledFor_idx" ON "FruitSamplingRun"("boothId", "scheduledFor");

-- AddForeignKey
ALTER TABLE "FruitCameraProfile" ADD CONSTRAINT "FruitCameraProfile_cameraId_fkey" FOREIGN KEY ("cameraId") REFERENCES "Camera"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FruitSamplingRun" ADD CONSTRAINT "FruitSamplingRun_cameraId_fkey" FOREIGN KEY ("cameraId") REFERENCES "Camera"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FruitSamplingRun" ADD CONSTRAINT "FruitSamplingRun_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "Field"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FruitSamplingRun" ADD CONSTRAINT "FruitSamplingRun_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FruitSamplingRun" ADD CONSTRAINT "FruitSamplingRun_boothId_fkey" FOREIGN KEY ("boothId") REFERENCES "Booth"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FruitSamplingRun" ADD CONSTRAINT "FruitSamplingRun_measurementRunId_fkey" FOREIGN KEY ("measurementRunId") REFERENCES "FruitMeasurementRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FruitSamplingRun" ADD CONSTRAINT "FruitSamplingRun_qualityAssessmentId_fkey" FOREIGN KEY ("qualityAssessmentId") REFERENCES "FruitQualityAssessment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
