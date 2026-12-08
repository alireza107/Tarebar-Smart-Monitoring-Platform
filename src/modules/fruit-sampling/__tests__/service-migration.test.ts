import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({
  db: { fruitSamplingRun: { findUnique: vi.fn() } },
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

vi.mock('@/lib/scope-guard', () => ({
  assertCameraScope: vi.fn(),
  getUserScopeIds: vi.fn(),
}))

vi.mock('@/modules/camera/service', () => ({
  cameraService: { getById: vi.fn() },
}))

vi.mock('@/modules/analysis-records/service', () => ({
  analysisRecordService: {
    recordMeasurementRun: vi.fn(),
    recordQualitySafely: vi.fn(),
  },
}))

vi.mock('../repository', () => ({
  visibleCameraWhere: vi.fn(),
  fruitSamplingRepository: {
    findProfile: vi.fn(),
    createRun: vi.fn(),
    finishRun: vi.fn(),
    markProfileSuccess: vi.fn(),
    markProfileFailure: vi.fn(),
  },
}))

import { db } from '@/lib/db'
import { cameraService } from '@/modules/camera/service'
import { analysisRecordService } from '@/modules/analysis-records/service'
import { fruitSamplingRepository } from '../repository'
import { firstDueAt, fruitSamplingService } from '../service'

const repo = vi.mocked(fruitSamplingRepository)
const records = vi.mocked(analysisRecordService)
const runs = vi.mocked(db.fruitSamplingRun)

const camera = {
  id: 'cam-1',
  name: 'دوربین ۱',
  streamUrl: 'rtsp://example/cam-1',
  fieldId: 'f1',
  marketId: 'm1',
  boothId: 'b1',
}

const profile = {
  id: 'profile-1',
  cameraId: 'cam-1',
  enabled: true,
  palletType: 'standard_large',
  corners: [],
  countIntervalMinutes: 5,
  qualityIntervalMinutes: 60,
  qualityEnabled: true,
  primaryForZone: true,
  zoneLabel: null,
  configVersion: 1,
  nextDueAt: null,
  lastScheduledAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  consecutiveFailures: 0,
  lastError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  camera: { ...camera, field: null, market: null, booth: null, calibrations: [{ id: 'cal-1' }] },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(cameraService.getById).mockResolvedValue(camera as never)
  repo.findProfile.mockResolvedValue(profile as never)
  repo.finishRun.mockResolvedValue({} as never)
  repo.markProfileSuccess.mockResolvedValue({} as never)
  repo.markProfileFailure.mockResolvedValue({} as never)
})

describe('firstDueAt', () => {
  it('spreads a fleet that is enabled together and never uses a fixed 5s slot', () => {
    const now = 1_760_000_000_000
    const offsets = Array.from({ length: 40 }, (_, index) =>
      firstDueAt(`cam-${index}`, 5, now).getTime() - now,
    )
    expect(new Set(offsets).size).toBeGreaterThan(30)
    expect(Math.min(...offsets)).toBeGreaterThanOrEqual(60_000)
    expect(Math.max(...offsets)).toBeLessThan(5 * 60_000 + 1)
    expect(offsets.every(offset => offset !== 5_000)).toBe(true)
  })

  it('is stable for the same camera', () => {
    const now = 1_760_000_000_000
    expect(firstDueAt('cam-1', 30, now).getTime()).toBe(
      firstDueAt('cam-1', 30, now).getTime(),
    )
  })
})

describe('fruitSamplingService.runNow', () => {
  it('enqueues a QUEUED manual run and returns without a model call', async () => {
    repo.createRun.mockResolvedValue({ id: 'run-1', status: 'QUEUED' } as never)

    const result = await fruitSamplingService.runNow('u1', 'ORG_ADMIN', 'cam-1')

    expect(repo.createRun).toHaveBeenCalledOnce()
    expect(repo.createRun).toHaveBeenCalledWith(
      expect.objectContaining({
        cameraId: 'cam-1',
        trigger: 'MANUAL',
        status: 'QUEUED',
        startedAt: null,
      }),
    )
    expect(result).toEqual({
      ok: true,
      queued: true,
      runId: 'run-1',
      status: 'QUEUED',
    })
    expect(records.recordMeasurementRun).not.toHaveBeenCalled()
  })
})

describe('fruitSamplingService.finalizeRun', () => {
  it('writes the count and quality stages once', async () => {
    runs.findUnique.mockResolvedValue({
      id: 'run-1',
      cameraId: 'cam-1',
      fieldId: 'f1',
      marketId: 'm1',
      boothId: 'b1',
      finishedAt: null,
      camera,
    } as never)
    records.recordMeasurementRun.mockResolvedValue({ id: 'measurement-1' } as never)
    records.recordQualitySafely.mockResolvedValue({ id: 'quality-1' } as never)

    const result = await fruitSamplingService.finalizeRun('run-1', {
      status: 'SUCCEEDED',
      startedAt: '2026-12-08T10:00:00.000Z',
      finishedAt: '2026-12-08T10:00:30.000Z',
      count: {
        fruit_count: 42,
        processed_frames: 1,
        total_observations: 42,
        service_job_id: 'job-abc',
        size_statistics: {
          count: 42,
          width_mm: { mean: 70.5 },
          length_mm: { mean: 80.25 },
          diameter_mm: { mean: 74.1 },
        },
      },
      quality: {
        has_fruit: true,
        label: 'تازه',
        freshness_score: 88,
        distribution: { fresh: 80, middle: 15, rotten: 5 },
        fruit_count_estimate: 42,
        confidence: 90,
        summary_fa: 'کیفیت مطلوب',
        frame_count: 1,
        inference_seconds: 1.2,
      },
      countArtifactRef: '/tmp/run-1/count.jpg',
      qualityArtifactRef: '/tmp/run-1/count.jpg',
      error: null,
    })

    expect(records.recordMeasurementRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'system' }),
      expect.objectContaining({ cameraId: 'cam-1' }),
      expect.objectContaining({ serviceJobId: 'job-abc', lastFruitCount: 42 }),
    )
    expect(repo.finishRun).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({
        status: 'SUCCEEDED',
        measurementRunId: 'measurement-1',
        qualityAssessmentId: 'quality-1',
      }),
    )
    expect(repo.markProfileSuccess).toHaveBeenCalledWith('cam-1')
    expect(result.ok).toBe(true)
  })

  it('is idempotent when the platform already closed the run', async () => {
    runs.findUnique.mockResolvedValue({
      id: 'run-1',
      cameraId: 'cam-1',
      fieldId: null,
      marketId: null,
      boothId: null,
      finishedAt: new Date(),
      camera,
    } as never)

    const result = await fruitSamplingService.finalizeRun('run-1', {
      status: 'SUCCEEDED',
      startedAt: '2026-12-08T10:00:00.000Z',
      finishedAt: '2026-12-08T10:00:30.000Z',
      count: null,
      quality: null,
      countArtifactRef: null,
      qualityArtifactRef: null,
      error: null,
    })

    expect(result.idempotent).toBe(true)
    expect(repo.finishRun).not.toHaveBeenCalled()
  })

  it('marks the run FAILED when the count stage never produced a result', async () => {
    runs.findUnique.mockResolvedValue({
      id: 'run-2',
      cameraId: 'cam-1',
      fieldId: null,
      marketId: null,
      boothId: null,
      finishedAt: null,
      camera,
    } as never)

    const result = await fruitSamplingService.finalizeRun('run-2', {
      status: 'FAILED',
      startedAt: '2026-12-08T10:00:00.000Z',
      finishedAt: '2026-12-08T10:00:30.000Z',
      count: null,
      quality: null,
      countArtifactRef: null,
      qualityArtifactRef: null,
      error: 'sam failed',
    })

    expect(result.ok).toBe(false)
    expect(repo.finishRun).toHaveBeenCalledWith(
      'run-2',
      expect.objectContaining({ status: 'FAILED', error: 'sam failed' }),
    )
    expect(repo.markProfileFailure).toHaveBeenCalled()
  })
})
