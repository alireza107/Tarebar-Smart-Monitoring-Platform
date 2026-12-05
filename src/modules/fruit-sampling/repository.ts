import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { getUserScopeIds } from '@/lib/scope-guard'
import type { Role } from '@/lib/permissions'
import type { FruitProfileWriteDto } from './schema'

export interface SamplingCameraWhere {
  cameraId?: string | { in: string[] }
  fieldId?: { in: string[] }
  marketId?: { in: string[] }
  boothId?: string
  camera?: { deletedAt: null }
}

/** Cameras a user may configure or report on, expressed as a Camera relation filter. */
export async function visibleCameraWhere(userId: string, role: Role): Promise<Prisma.CameraWhereInput> {
  const base: Prisma.CameraWhereInput = { deletedAt: null }
  if (role === 'ORG_ADMIN') return base
  const scope = await getUserScopeIds(userId)
  if (role === 'FIELD_MANAGER') {
    return {
      ...base,
      OR: [
        { fieldId: { in: scope.fieldIds } },
        { market: { fieldId: { in: scope.fieldIds } } },
        { booth: { market: { fieldId: { in: scope.fieldIds } } } },
      ],
    }
  }
  return {
    ...base,
    OR: [
      { marketId: { in: scope.marketIds } },
      { booth: { marketId: { in: scope.marketIds } } },
    ],
  }
}

const cameraInclude = {
  camera: {
    select: {
      id: true,
      name: true,
      streamUrl: true,
      fieldId: true,
      marketId: true,
      boothId: true,
      field: { select: { id: true, name: true } },
      market: { select: { id: true, name: true } },
      booth: { select: { id: true, number: true } },
      calibrations: {
        select: { id: true, reprojectionError: true, resolutionWidth: true, resolutionHeight: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  },
} as const

export const fruitSamplingRepository = {
  listProfiles: (cameraWhere: Prisma.CameraWhereInput) =>
    db.fruitCameraProfile.findMany({
      where: { camera: cameraWhere },
      include: cameraInclude,
      orderBy: { camera: { name: 'asc' } },
    }),

  findProfile: (cameraId: string) =>
    db.fruitCameraProfile.findUnique({ where: { cameraId }, include: cameraInclude }),

  upsertProfile: (cameraId: string, data: FruitProfileWriteDto, nextDueAt: Date | null) =>
    db.fruitCameraProfile.upsert({
      where: { cameraId },
      create: {
        cameraId,
        ...data,
        corners: data.corners as unknown as Prisma.InputJsonValue,
        nextDueAt,
      },
      update: {
        enabled: data.enabled,
        palletType: data.palletType,
        corners: data.corners as unknown as Prisma.InputJsonValue,
        countIntervalMinutes: data.countIntervalMinutes,
        qualityIntervalMinutes: data.qualityIntervalMinutes,
        qualityEnabled: data.qualityEnabled,
        primaryForZone: data.primaryForZone,
        zoneLabel: data.zoneLabel ?? null,
        configVersion: { increment: 1 },
        ...(data.enabled ? { nextDueAt } : { nextDueAt: null }),
      },
      include: cameraInclude,
    }),

  /**
   * Atomically take the next due profile. `SKIP LOCKED` lets several app
   * instances run the loop without two of them sampling the same camera, and
   * the next due time is advanced from *now* so a missed window is never
   * replayed as a burst.
   */
  claimDueProfile: async () => {
    const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      WITH due AS (
        SELECT p.id
        FROM "FruitCameraProfile" p
        JOIN "Camera" c ON c.id = p."cameraId"
        WHERE p.enabled = TRUE
          AND p."nextDueAt" IS NOT NULL
          AND p."nextDueAt" <= now()
          AND c."deletedAt" IS NULL
          AND c."streamUrl" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM "FruitSamplingRun" r
            WHERE r."cameraId" = p."cameraId"
              AND r.status IN ('QUEUED', 'RUNNING')
          )
        ORDER BY p."nextDueAt"
        FOR UPDATE OF p SKIP LOCKED
        LIMIT 1
      )
      UPDATE "FruitCameraProfile" p
      SET "nextDueAt" = now() + make_interval(mins => p."countIntervalMinutes"),
          "lastScheduledAt" = now(),
          "updatedAt" = now()
      FROM due
      WHERE p.id = due.id
      RETURNING p.id
    `)
    const id = rows[0]?.id
    if (!id) return null
    return db.fruitCameraProfile.findUnique({ where: { id }, include: cameraInclude })
  },

  /** A crashed process must not block its camera forever. */
  failStaleRuns: (olderThan: Date) =>
    db.fruitSamplingRun.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: olderThan } },
      data: {
        status: 'FAILED',
        finishedAt: new Date(),
        error: 'اجرای قبلی بدون نتیجه پایان یافت (restart یا timeout)',
      },
    }),

  createRun: (data: Prisma.FruitSamplingRunUncheckedCreateInput) =>
    db.fruitSamplingRun.create({ data }),

  finishRun: (id: string, data: Prisma.FruitSamplingRunUncheckedUpdateInput) =>
    db.fruitSamplingRun.update({ where: { id }, data }),

  markProfileSuccess: (cameraId: string) =>
    db.fruitCameraProfile.update({
      where: { cameraId },
      data: { lastSuccessAt: new Date(), consecutiveFailures: 0, lastError: null },
    }),

  markProfileFailure: (cameraId: string, error: string) =>
    db.fruitCameraProfile.update({
      where: { cameraId },
      data: {
        lastFailureAt: new Date(),
        lastError: error.slice(0, 2000),
        consecutiveFailures: { increment: 1 },
      },
    }),

  listRuns: (where: Prisma.FruitSamplingRunWhereInput, take = 50) =>
    db.fruitSamplingRun.findMany({
      where,
      include: {
        camera: { select: { id: true, name: true } },
        field: { select: { id: true, name: true } },
        market: { select: { id: true, name: true } },
        booth: { select: { id: true, number: true } },
        qualityAssessment: {
          select: {
            id: true,
            freshnessScore: true,
            grade: true,
            freshPercent: true,
            middlePercent: true,
            rottenPercent: true,
            evaluatedFruitsCount: true,
            fruitCountEstimate: true,
            createdAt: true,
          },
        },
      },
      orderBy: { scheduledFor: 'desc' },
      take,
    }),

  countRunsByStatus: (where: Prisma.FruitSamplingRunWhereInput) =>
    db.fruitSamplingRun.groupBy({ by: ['cameraId', 'status'], where, _count: { _all: true } }),
}
