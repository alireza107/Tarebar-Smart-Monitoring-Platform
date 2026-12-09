-- Camera provisioning through the MediaMTX Control API.

CREATE TYPE "CameraSourceType" AS ENUM ('PUSH', 'RTSP');

ALTER TABLE "Camera"
    ADD COLUMN "sourceType" "CameraSourceType" NOT NULL DEFAULT 'PUSH',
    ADD COLUMN "sourceUrl" TEXT,
    ADD COLUMN "mediamtxPath" TEXT,
    ADD COLUMN "sourceOnDemand" BOOLEAN NOT NULL DEFAULT true;

CREATE UNIQUE INDEX "Camera_mediamtxPath_key" ON "Camera"("mediamtxPath");
