-- One annotated frame per sampling run replaces per-fruit crop files.
ALTER TABLE "FruitSamplingRun" ADD COLUMN "previewUrl" TEXT;
