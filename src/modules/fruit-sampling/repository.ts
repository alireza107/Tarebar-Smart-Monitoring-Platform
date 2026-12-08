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
