import { setTimeout as delay } from 'node:timers/promises'
import type { FruitCameraProfile } from '@prisma/client'
import { logger } from '@/lib/logger'
import { serviceAuthHeaders } from '@/lib/service-token'
import { analysisRecordService } from '@/modules/analysis-records/service'
import { fruitQualityResultSchema, type CreateMeasurementRunDto } from '@/modules/analysis-records/schema'
import { deriveAnalyticsRtspUrl } from '@/modules/camera/stream'
import { fruitSamplingRepository } from './repository'
import { runSizeStatistics, type FruitFrameLike } from './stats'

export interface SamplingCamera {
  id: string
  name: string
  streamUrl: string | null
  fieldId: string | null
  marketId: string | null
  boothId: string | null
}

type ProfileWithCamera = FruitCameraProfile & { camera: SamplingCamera }
type Point = { x: number; y: number }

interface FruitJob {
  id: string
  status: 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled'
  camera_id: string
  input_id: string
  crop_box?: number[]
  error?: string
  result?: {
    processed_frame_count?: number
    total_fruit_observations?: number
    measurement_mode?: string
    frames?: Array<FruitFrameLike & { num_fruits?: number }>
  }
}

const JOB_TIMEOUT_MS = Number(process.env.FRUIT_SAMPLING_JOB_TIMEOUT_MS ?? 300_000)
const SYSTEM_ACTOR = { id: 'system', name: 'زمان‌بند تحلیل میوه' }

function bases() {
  return {
    fruit: (process.env.FRUIT_PIPELINE_API_URL ?? 'http://localhost:8010').replace(/\/+$/, ''),
    analytics: (process.env.VIDEO_ANALYTICS_API_URL ?? 'http://localhost:8000').replace(/\/+$/, ''),
  }
}

async function upstreamJson<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.data == null) {
    throw new Error(typeof body?.detail === 'string' ? body.detail : fallback)
  }
  return body.data as T
}

function absoluteCorners(corners: Point[], width: number, height: number) {
  return corners.map(point => ({
    x: Math.min(width, Math.max(0, point.x * width)),
    y: Math.min(height, Math.max(0, point.y * height)),
  }))
}

async function waitForJob(jobUrl: string, headers: Record<string, string>): Promise<FruitJob> {
  const deadline = Date.now() + JOB_TIMEOUT_MS
  for (;;) {
    const job = await upstreamJson<FruitJob>(
      await fetch(jobUrl, { headers, cache: 'no-store', signal: AbortSignal.timeout(30_000) }),
      'دریافت نتیجه شمارش میوه ممکن نشد',
    )
    if (job.status === 'completed' && job.result) return job
    if (['failed', 'cancelled'].includes(job.status)) {
      throw new Error(job.error || 'شمارش میوه ناموفق بود')
    }
    if (Date.now() >= deadline) throw new Error('شمارش میوه از مهلت تعیین‌شده بیشتر طول کشید')
    await delay(1_500)
  }
}

async function evaluateQuality(jobUrl: string, headers: Record<string, string>) {
  const { analytics } = bases()
  const crop = await fetch(`${jobUrl}/artifacts/pallet_crop.png`, {
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  })
  if (!crop.ok) throw new Error('برش پالت برای ارزیابی کیفیت در دسترس نیست')
  const form = new FormData()
  form.set('media', await crop.blob(), 'pallet-crop.png')
  form.set('num_frames', '1')
  const response = await fetch(`${analytics}/api/v1/fruit-quality`, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(180_000),
  })
  return upstreamJson<Record<string, unknown>>(response, 'ارزیابی کیفیت میوه ممکن نشد')
}

/**
 * Run one captured-frame sampling attempt. The caller has already claimed the
 * profile and created a RUNNING row, so every exit path must close that row.
 */
export async function executeSamplingRun(
  runId: string,
  profile: ProfileWithCamera,
  options: { qualityRequested: boolean; trigger: 'SCHEDULED' | 'MANUAL' },
): Promise<{ ok: boolean; error?: string }> {
  const { fruit, analytics } = bases()
  const headers = serviceAuthHeaders({ id: SYSTEM_ACTOR.id, role: 'ORG_ADMIN' })
  const camera = profile.camera
  let inputId: string | null = null
  try {
    if (!camera.streamUrl) throw new Error('آدرس استریم دوربین تنظیم نشده است')
    const corners = profile.corners as unknown as Point[]

    const input = await upstreamJson<{ id: string; width: number; height: number }>(
      await fetch(`${fruit}/api/v1/stream-inputs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          camera_id: camera.id,
          stream_url: deriveAnalyticsRtspUrl(camera.streamUrl),
          allow_unsafe_resize: false,
        }),
        signal: AbortSignal.timeout(60_000),
      }),
      'دریافت فریم زنده دوربین ممکن نشد',
    )
    inputId = input.id

    const job = await upstreamJson<FruitJob>(
      await fetch(`${fruit}/api/v1/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          input_id: input.id,
          camera_id: camera.id,
          corners: absoluteCorners(corners, input.width, input.height),
          pallet_type: profile.palletType,
          processing_mode: 'interval',
          inference_mode: 'sam_only',
          use_captured_frame: true,
          crop_to_pallet: true,
          resize_to_calibration: false,
          allow_unsafe_resize: false,
        }),
        signal: AbortSignal.timeout(60_000),
      }),
      'شروع شمارش دوره‌ای میوه ممکن نشد',
    )
    if (job.input_id !== input.id || job.camera_id !== camera.id) {
      throw new Error('فریم ثبت‌شده با دوربین مطابقت ندارد')
    }
    const jobUrl = `${fruit}/api/v1/jobs/${encodeURIComponent(job.id)}`
    const completed = await waitForJob(jobUrl, headers)
    const result = completed.result ?? {}
    const frames = result.frames ?? []
    const sizeStatistics = runSizeStatistics(frames)
    const lastFrame = frames[frames.length - 1]
    const fruitCount = lastFrame?.num_fruits ?? null

    const measurement = await analysisRecordService.recordMeasurementRun(
      SYSTEM_ACTOR,
      {
        cameraId: camera.id,
        fieldId: camera.fieldId,
        marketId: camera.marketId,
        boothId: camera.boothId,
      },
      {
        cameraId: camera.id,
        serviceJobId: completed.id,
        source: 'LIVE',
        processingMode: 'interval',
        palletType: profile.palletType,
        processedFrames: result.processed_frame_count ?? frames.length,
        totalFruitObservations: result.total_fruit_observations ?? 0,
        lastFruitCount: fruitCount,
        avgWidthMm: sizeStatistics?.width_mm?.mean ?? null,
        avgLengthMm: sizeStatistics?.length_mm?.mean ?? null,
        avgDiameterMm: sizeStatistics?.diameter_mm?.mean ?? null,
        sizeStatistics: sizeStatistics
          ? (sizeStatistics as unknown as NonNullable<CreateMeasurementRunDto['sizeStatistics']>)
          : null,
      },
    )

    let qualityAssessmentId: string | null = null
    let qualityError: string | null = null
    if (options.qualityRequested && profile.qualityEnabled) {
      try {
        const quality = await evaluateQuality(jobUrl, headers)
        const merged = await fetch(`${analytics}/api/v1/fruit-quality/merge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            quality: { ...quality, roi_crop_box: completed.crop_box ?? [] },
            counting_result: result,
          }),
          signal: AbortSignal.timeout(120_000),
        })
        const combined = fruitQualityResultSchema.safeParse(
          await upstreamJson(merged, 'ادغام کیفیت و شمارش ممکن نشد'),
        )
        if (!combined.success) throw new Error('ساختار نتیجه کیفیت معتبر نیست')
        const record = await analysisRecordService.recordQualitySafely({
          actor: SYSTEM_ACTOR,
          source: 'LIVE',
          target: {
            cameraId: camera.id,
            fieldId: camera.fieldId,
            marketId: camera.marketId,
            boothId: camera.boothId,
          },
          result: combined.data,
        })
        qualityAssessmentId = record?.id ?? null
      } catch (qualityFailure) {
        qualityError = qualityFailure instanceof Error ? qualityFailure.message : 'ارزیابی کیفیت ناموفق بود'
        logger.warn({ err: qualityFailure, cameraId: camera.id }, 'scheduled fruit quality failed')
      }
    }

    await fruitSamplingRepository.finishRun(runId, {
      status: 'SUCCEEDED',
      finishedAt: new Date(),
      measurementMode: result.measurement_mode ?? null,
      fruitCount,
      processedFrames: result.processed_frame_count ?? frames.length,
      totalFruitObservations: result.total_fruit_observations ?? 0,
      sizeStatistics: sizeStatistics
        ? (sizeStatistics as unknown as import('@prisma/client').Prisma.InputJsonValue)
        : undefined,
      measurementRunId: measurement.id,
      qualityAssessmentId,
      error: qualityError,
    })
    await fruitSamplingRepository.markProfileSuccess(camera.id)
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'نمونه‌برداری دوره‌ای ناموفق بود'
    await fruitSamplingRepository
      .finishRun(runId, { status: 'FAILED', finishedAt: new Date(), error: message.slice(0, 2000) })
      .catch(finishError => logger.error({ err: finishError, runId }, 'failed to close sampling run'))
    await fruitSamplingRepository
      .markProfileFailure(camera.id, message)
      .catch(profileError => logger.error({ err: profileError, cameraId: camera.id }, 'failed to mark sampling failure'))
    logger.error({ err: error, cameraId: camera.id, runId }, 'scheduled fruit sampling failed')
    return { ok: false, error: message }
  } finally {
    if (inputId) {
      await fetch(`${fruit}/api/v1/stream-inputs/${encodeURIComponent(inputId)}`, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(15_000),
      }).catch(cleanupError => logger.warn({ err: cleanupError, inputId }, 'failed to remove captured stream input'))
    }
  }
}
