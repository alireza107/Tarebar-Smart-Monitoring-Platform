import type { FruitSamplingStatus, Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { addDays, businessDate, businessRangeToUtc } from '@/lib/dates'
import { logger } from '@/lib/logger'
import type { Role } from '@/lib/permissions'
import { assertCameraScope } from '@/lib/scope-guard'
import { cameraService } from '@/modules/camera/service'
import {
  fruitSamplingRepository,
  visibleCameraWhere,
} from './repository'
import { executeSamplingRun } from './runner'
import type { FruitProfileWriteDto, FruitSamplingReportQuery } from './schema'
import { poolSizeStatistics, type RunSizeStatistics } from './stats'

interface SamplingProfileView {
  id: string
  cameraId: string
  cameraName: string
  enabled: boolean
  palletType: string
  corners: Array<{ x: number; y: number }>
  countIntervalMinutes: number
  qualityIntervalMinutes: number
  qualityEnabled: boolean
  primaryForZone: boolean
  zoneLabel: string | null
  configVersion: number
  nextDueAt: Date | null
  lastScheduledAt: Date | null
  lastSuccessAt: Date | null
  lastFailureAt: Date | null
  consecutiveFailures: number
  lastError: string | null
  calibrated: boolean
  calibrationError: number | null
  location: {
    fieldId: string | null
    fieldName: string | null
    marketId: string | null
    marketName: string | null
    boothId: string | null
    boothName: string | null
  }
}

interface QualityAggregate {
  samples: number
  evaluatedFruits: number
  freshnessScore: number | null
  freshPercent: number | null
  middlePercent: number | null
  rottenPercent: number | null
  grades: Record<string, number>
}

interface CameraReport {
  cameraId: string
  cameraName: string
  location: SamplingProfileView['location']
  countIntervalMinutes: number
  qualityIntervalMinutes: number
  qualityEnabled: boolean
  primaryForZone: boolean
  latest: {
    at: string
    fruitCount: number | null
    freshnessScore: number | null
    grade: string | null
    measurementMode: string | null
    status: FruitSamplingStatus
    previewUrl: string | null
  } | null
  counts: { samples: number; latest: number | null; mean: number | null; median: number | null; min: number | null; max: number | null }
  size: RunSizeStatistics | null
  quality: QualityAggregate
  coverage: {
    expectedCountRuns: number
    successfulCountRuns: number
    countPercent: number | null
    expectedQualityRuns: number
    successfulQualityRuns: number
    qualityPercent: number | null
    failures: number
  }
  flags: string[]
  lastError: string | null
}

function median(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
  return Number(value.toFixed(2))
}

function weightedQuality(
  assessments: Array<{
    freshnessScore: number
    freshPercent: number
    middlePercent: number
    rottenPercent: number
    grade: string | null
    evaluatedFruitsCount: number | null
    fruitCountEstimate: number | null
  }>,
): QualityAggregate {
  const aggregate: QualityAggregate = {
    samples: assessments.length,
    evaluatedFruits: 0,
    freshnessScore: null,
    freshPercent: null,
    middlePercent: null,
    rottenPercent: null,
    grades: {},
  }
  if (assessments.length === 0) return aggregate
  let weightSum = 0
  let freshness = 0
  let fresh = 0
  let middle = 0
  let rotten = 0
  for (const item of assessments) {
    const weight = Math.max(1, item.evaluatedFruitsCount ?? item.fruitCountEstimate ?? 1)
    weightSum += weight
    aggregate.evaluatedFruits += weight
    freshness += item.freshnessScore * weight
    fresh += item.freshPercent * weight
    middle += item.middlePercent * weight
    rotten += item.rottenPercent * weight
    if (item.grade) aggregate.grades[item.grade] = (aggregate.grades[item.grade] ?? 0) + 1
  }
  aggregate.freshnessScore = Number((freshness / weightSum).toFixed(1))
  aggregate.freshPercent = Number((fresh / weightSum).toFixed(1))
  aggregate.middlePercent = Number((middle / weightSum).toFixed(1))
  aggregate.rottenPercent = Number((rotten / weightSum).toFixed(1))
  return aggregate
}

function qualityDue(now: Date, countInterval: number, qualityInterval: number): boolean {
  if (qualityInterval % countInterval !== 0) return false
  const slot = Math.floor(now.getTime() / (countInterval * 60_000))
  return slot % (qualityInterval / countInterval) === 0
}

function profileView(profile: NonNullable<Awaited<ReturnType<typeof fruitSamplingRepository.findProfile>>>): SamplingProfileView {
  const camera = profile.camera
  const calibration = camera.calibrations[0] ?? null
  return {
    id: profile.id,
    cameraId: profile.cameraId,
    cameraName: camera.name,
    enabled: profile.enabled,
    palletType: profile.palletType,
    corners: profile.corners as unknown as Array<{ x: number; y: number }>,
    countIntervalMinutes: profile.countIntervalMinutes,
    qualityIntervalMinutes: profile.qualityIntervalMinutes,
    qualityEnabled: profile.qualityEnabled,
    primaryForZone: profile.primaryForZone,
    zoneLabel: profile.zoneLabel,
    configVersion: profile.configVersion,
    nextDueAt: profile.nextDueAt,
    lastScheduledAt: profile.lastScheduledAt,
    lastSuccessAt: profile.lastSuccessAt,
    lastFailureAt: profile.lastFailureAt,
    consecutiveFailures: profile.consecutiveFailures,
    lastError: profile.lastError,
    calibrated: calibration !== null,
    calibrationError: calibration?.reprojectionError ?? null,
    location: {
      fieldId: camera.fieldId,
      fieldName: camera.field?.name ?? null,
      marketId: camera.marketId,
      marketName: camera.market?.name ?? null,
      boothId: camera.boothId,
      boothName: camera.booth?.number ?? null,
    },
  }
}

export const fruitSamplingService = {
  async listProfiles(userId: string, role: Role) {
    const cameraWhere = await visibleCameraWhere(userId, role)
    const profiles = await fruitSamplingRepository.listProfiles(cameraWhere)
    return profiles.map(profileView)
  },

  async getForCamera(cameraId: string) {
    const profile = await fruitSamplingRepository.findProfile(cameraId)
    return profile ? profileView(profile) : null
  },

  async saveProfile(
    userId: string,
    role: Role,
    cameraId: string,
    data: FruitProfileWriteDto,
  ) {
    const camera = await cameraService.getById(cameraId)
    if (!camera) throw new Error('دوربین یافت نشد')
    await assertCameraScope(userId, role, camera)

    const calibration = await db.cameraCalibration.findFirst({
      where: { cameraId },
      select: { id: true },
    })
    if (data.enabled && !calibration) {
      throw new Error('برای فعال‌سازی نمونه‌برداری، ابتدا دوربین را کالیبره کنید')
    }
    if (data.enabled && !camera.streamUrl) {
      throw new Error('برای فعال‌سازی نمونه‌برداری، آدرس استریم دوربین لازم است')
    }

    const profile = await fruitSamplingRepository.upsertProfile(
      cameraId,
      data,
      data.enabled ? new Date(Date.now() + 5_000) : null,
    )
    return profileView(profile)
  },

  /** Claim and process at most `limit` due cameras. Safe to call on a timer. */
  async tick(limit = 1) {
    const results: Array<{ cameraId: string; ok: boolean; error?: string }> = []
    const jobTimeout = Number(process.env.FRUIT_SAMPLING_JOB_TIMEOUT_MS ?? 300_000)
    await fruitSamplingRepository.failStaleRuns(new Date(Date.now() - jobTimeout - 120_000))
    for (let index = 0; index < limit; index += 1) {
      const profile = await fruitSamplingRepository.claimDueProfile()
      if (!profile) break
      const now = new Date()
      const requested = profile.qualityEnabled
        && qualityDue(now, profile.countIntervalMinutes, profile.qualityIntervalMinutes)
      const run = await fruitSamplingRepository.createRun({
        cameraId: profile.cameraId,
        fieldId: profile.camera.fieldId,
        marketId: profile.camera.marketId,
        boothId: profile.camera.boothId,
        trigger: 'SCHEDULED',
        status: 'RUNNING',
        scheduledFor: profile.lastScheduledAt ?? now,
        startedAt: now,
        countIntervalMinutes: profile.countIntervalMinutes,
        qualityRequested: requested,
      })
      const outcome = await executeSamplingRun(run.id, profile, {
        qualityRequested: requested,
        trigger: 'SCHEDULED',
      })
      results.push({ cameraId: profile.cameraId, ...outcome })
    }
    if (results.length > 0) logger.info({ results }, 'fruit sampling tick finished')
    return results
  },

  async runNow(userId: string, role: Role, cameraId: string) {
    const camera = await cameraService.getById(cameraId)
    if (!camera) throw new Error('دوربین یافت نشد')
    await assertCameraScope(userId, role, camera)
    const profile = await fruitSamplingRepository.findProfile(cameraId)
    if (!profile) throw new Error('پروفایل نمونه‌برداری این دوربین تنظیم نشده است')
    const calibration = profile.camera.calibrations[0] ?? null
    if (!calibration) throw new Error('برای اجرای نمونه‌برداری، ابتدا دوربین را کالیبره کنید')
    const now = new Date()
    const run = await fruitSamplingRepository.createRun({
      cameraId,
      fieldId: profile.camera.fieldId,
      marketId: profile.camera.marketId,
      boothId: profile.camera.boothId,
      trigger: 'MANUAL',
      status: 'RUNNING',
      scheduledFor: now,
      startedAt: now,
      countIntervalMinutes: profile.countIntervalMinutes,
      qualityRequested: profile.qualityEnabled,
    })
    return executeSamplingRun(run.id, profile, {
      qualityRequested: profile.qualityEnabled,
      trigger: 'MANUAL',
    })
  },

  async report(userId: string, role: Role, query: FruitSamplingReportQuery) {
    const to = query.to ?? businessDate()
    const from = query.from ?? addDays(to, -6)
    const range = businessRangeToUtc(from, to)
    const cameraWhere = await visibleCameraWhere(userId, role)
    if (query.cameraId) cameraWhere.id = query.cameraId
    if (query.locationId) {
      if (query.locationType === 'field') cameraWhere.fieldId = query.locationId
      if (query.locationType === 'market') cameraWhere.marketId = query.locationId
      if (query.locationType === 'booth') cameraWhere.boothId = query.locationId
    }

    const profiles = (await fruitSamplingRepository.listProfiles(cameraWhere))
      .filter(profile => profile.enabled)
    const cameraIds = profiles.map(profile => profile.cameraId)
    const runWhere: Prisma.FruitSamplingRunWhereInput = {
      cameraId: { in: cameraIds },
      trigger: 'SCHEDULED',
      scheduledFor: { gte: range.start, lt: range.end },
    }
    const runs = cameraIds.length > 0 ? await fruitSamplingRepository.listRuns(runWhere, 20_000) : []
    const byCamera = new Map<string, typeof runs>()
    for (const run of runs) {
      const list = byCamera.get(run.cameraId) ?? []
      list.push(run)
      byCamera.set(run.cameraId, list)
    }

    const cameras: CameraReport[] = profiles.map(profile => {
      const view = profileView(profile)
      const cameraRuns = byCamera.get(profile.cameraId) ?? []
      const succeeded = cameraRuns.filter(run => run.status === 'SUCCEEDED')
      const failed = cameraRuns.filter(run => run.status === 'FAILED')
      const countRuns = succeeded.filter(run => typeof run.fruitCount === 'number')
      const counts = countRuns.map(run => run.fruitCount as number)
      const latest = succeeded[0] ?? null
      const assessments = succeeded
        .map(run => run.qualityAssessment)
        .filter((item): item is NonNullable<typeof item> => item !== null)
      // Do not punish a camera for the days before its profile existed.
      const activeFrom = profile.createdAt > range.start ? profile.createdAt : range.start
      const activeMinutes = Math.max(1, Math.floor((range.end.getTime() - activeFrom.getTime()) / 60_000))
      const expectedCountRuns = Math.max(1, Math.floor(activeMinutes / profile.countIntervalMinutes))
      const expectedQualityRuns = profile.qualityEnabled
        ? Math.max(1, Math.floor(activeMinutes / profile.qualityIntervalMinutes))
        : 0
      const ageMinutes = latest
        ? (Date.now() - latest.scheduledFor.getTime()) / 60_000
        : null
      const flags: string[] = []
      if (!view.calibrated) flags.push('کالیبراسیون ندارد')
      if (!latest) flags.push('داده‌ای ثبت نشده')
      if (ageMinutes !== null && ageMinutes > profile.countIntervalMinutes * 2.5) flags.push('داده قدیمی')
      if ((latest?.measurementMode ?? '') === 'estimated') flags.push('اندازه تخمینی')
      if (latest && latest.fruitCount === 0) flags.push('میوه‌ای دیده نشد')
      if (failed.length > 0) flags.push('اجرای ناموفق')
      if (profile.qualityEnabled && assessments.length === 0) flags.push('کیفیت ثبت نشده')

      return {
        cameraId: profile.cameraId,
        cameraName: profile.camera.name,
        location: view.location,
        countIntervalMinutes: profile.countIntervalMinutes,
        qualityIntervalMinutes: profile.qualityIntervalMinutes,
        qualityEnabled: profile.qualityEnabled,
        primaryForZone: profile.primaryForZone,
        latest: latest
          ? {
              at: latest.scheduledFor.toISOString(),
              fruitCount: latest.fruitCount,
              freshnessScore: latest.qualityAssessment?.freshnessScore ?? null,
              grade: latest.qualityAssessment?.grade ?? null,
              measurementMode: latest.measurementMode,
              status: latest.status,
              previewUrl: latest.previewUrl,
            }
          : null,
        counts: {
          samples: counts.length,
          latest: latest?.fruitCount ?? null,
          mean: counts.length ? Number((counts.reduce((sum, value) => sum + value, 0) / counts.length).toFixed(2)) : null,
          median: median(counts),
          min: counts.length ? Math.min(...counts) : null,
          max: counts.length ? Math.max(...counts) : null,
        },
        size: poolSizeStatistics(succeeded),
        quality: weightedQuality(assessments),
        coverage: {
          expectedCountRuns,
          successfulCountRuns: succeeded.length,
          countPercent: Number(((succeeded.length / expectedCountRuns) * 100).toFixed(1)),
          expectedQualityRuns,
          successfulQualityRuns: assessments.length,
          qualityPercent: expectedQualityRuns > 0
            ? Number(((assessments.length / expectedQualityRuns) * 100).toFixed(1))
            : null,
          failures: failed.length,
        },
        flags,
        lastError: profile.lastError,
        nextDueAt: profile.nextDueAt?.toISOString() ?? null,
      }
    })

    const primary = cameras.filter(camera => camera.primaryForZone)
    const latestCounts = primary
      .map(camera => camera.latest?.fruitCount)
      .filter((value): value is number => typeof value === 'number')
    const overallQuality = weightedQuality(
      runs.flatMap(run => (run.qualityAssessment ? [run.qualityAssessment] : [])),
    )
    const successfulRuns = runs.filter(run => run.status === 'SUCCEEDED')
    const expectedCount = cameras.reduce((sum, camera) => sum + camera.coverage.expectedCountRuns, 0)
    const successfulCount = cameras.reduce((sum, camera) => sum + camera.coverage.successfulCountRuns, 0)

    return {
      range: { from, to },
      summary: {
        cameras: cameras.length,
        reportingCameras: primary.length,
        camerasWithData: cameras.filter(camera => camera.latest !== null).length,
        latestFruitTotal: latestCounts.length ? latestCounts.reduce((sum, value) => sum + value, 0) : null,
        medianCameraCount: median(latestCounts),
        sizes: poolSizeStatistics(successfulRuns),
        quality: overallQuality,
        coverage: {
          expectedCountRuns: expectedCount,
          successfulCountRuns: successfulCount,
          countPercent: expectedCount ? Number(((successfulCount / expectedCount) * 100).toFixed(1)) : null,
          failures: runs.filter(run => run.status === 'FAILED').length,
        },
        exceptionCameras: cameras.filter(camera => camera.flags.length > 0).length,
      },
      cameras,
    }
  },
}

export type FruitSamplingReport = Awaited<ReturnType<typeof fruitSamplingService.report>>
export type FruitSamplingProfile = Awaited<ReturnType<typeof fruitSamplingService.listProfiles>>[number]
