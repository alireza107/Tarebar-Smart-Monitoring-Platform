import { NextRequest, NextResponse } from 'next/server'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import { forbidden, notFound, serverError, unauthorized, validationError } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import { assertCameraScope, ScopeError } from '@/lib/scope-guard'
import { logger } from '@/lib/logger'
import { serviceAuthHeaders } from '@/lib/service-token'
import { fruitQualityResultSchema } from '@/modules/analysis-records/schema'
import { analysisRecordService } from '@/modules/analysis-records/service'
import { cameraService } from '@/modules/camera/service'
import type { Role } from '@/lib/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

const pointSchema = z.object({
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
})

const requestSchema = z.object({
  inputId: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  corners: z.array(pointSchema).length(4),
  palletType: z.string().min(1).max(60),
  palletWidthMm: z.number().positive().nullable().optional(),
  palletLengthMm: z.number().positive().nullable().optional(),
  allowUnsafeResize: z.boolean().default(false),
  maxCalibrationError: z.number().positive().default(3),
  minPalletOverlap: z.number().min(0).max(1).default(0.5),
  estimateFromMasks: z.boolean().default(false),
})

type Params = { params: Promise<{ id: string }> }

type FruitJob = {
  id: string
  status: 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled'
  camera_id: string
  input_id: string
  crop_box: number[]
  error?: string
  result?: Record<string, unknown>
}

async function upstreamJson<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.data == null) {
    throw new Error(typeof body?.detail === 'string' ? body.detail : fallback)
  }
  return body.data as T
}

async function waitForCounting(
  initial: FruitJob, readJob: () => Promise<FruitJob>, signal: AbortSignal,
) {
  let job = initial
  while (['queued', 'running', 'cancelling'].includes(job.status)) {
    await delay(1500, undefined, { signal })
    job = await readJob()
  }
  if (job.status !== 'completed' || !job.result) {
    throw new Error(job.error || 'شمارش و اندازه‌گیری میوه کامل نشد')
  }
  return job.result
}

export async function POST(req: NextRequest, { params }: Params) {
  const stop = new AbortController()
  const signal = AbortSignal.any([req.signal, stop.signal, AbortSignal.timeout(540_000)])
  let cancelCounting: (() => Promise<Response>) | undefined
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'read')

    const parsed = requestSchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) return validationError(parsed.error)

    const { id } = await params
    const camera = await cameraService.getById(id)
    if (!camera) return notFound()
    await assertCameraScope(session.user.id, session.user.role as Role, camera)
    const fruitBase = (process.env.FRUIT_PIPELINE_API_URL ?? 'http://localhost:8010').replace(/\/+$/, '')
    const analyticsBase = (process.env.VIDEO_ANALYTICS_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')
    const authHeaders = serviceAuthHeaders(session.user)
    const request = parsed.data

    const jobResponse = await fetch(`${fruitBase}/api/v1/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        input_id: request.inputId,
        camera_id: camera.id,
        corners: request.corners,
        pallet_type: request.palletType,
        pallet_width_mm: request.palletWidthMm ?? null,
        pallet_length_mm: request.palletLengthMm ?? null,
        max_calibration_error: request.maxCalibrationError,
        min_pallet_overlap: request.minPalletOverlap,
        processing_mode: 'interval',
        inference_mode: 'sam_only',
        estimate_from_masks: request.estimateFromMasks,
        resize_to_calibration: false,
        allow_unsafe_resize: request.allowUnsafeResize,
        use_captured_frame: true,
        crop_to_pallet: true,
      }),
      signal,
    })
    const job = await upstreamJson<FruitJob>(jobResponse, 'شروع شمارش و اندازه‌گیری میوه ممکن نشد')
    const jobUrl = `${fruitBase}/api/v1/jobs/${encodeURIComponent(job.id)}`
    cancelCounting = () => fetch(`${jobUrl}/cancel`, {
      method: 'POST', headers: authHeaders, signal: AbortSignal.timeout(5_000),
    })
    if (job.camera_id !== camera.id || job.input_id !== request.inputId || job.crop_box?.length !== 4) {
      throw new Error('فریم مشترک با دوربین و ورودی انتخاب‌شده مطابقت ندارد')
    }

    const evaluateCrop = async () => {
      const crop = await fetch(`${jobUrl}/artifacts/pallet_crop.png`, {
        headers: authHeaders, cache: 'no-store', signal,
      })
      if (!crop.ok) throw new Error('خواندن برش مشترک پالت ممکن نشد')
      const form = new FormData()
      form.set('media', await crop.blob(), 'pallet-crop.png')
      form.set('num_frames', '1')
      const response = await fetch(`${analyticsBase}/api/v1/fruit-quality`, {
        method: 'POST', headers: authHeaders, body: form, signal,
      })
      return upstreamJson<Record<string, unknown>>(response, 'ارزیابی کیفیت میوه ممکن نشد')
    }

    const [countingResult, quality] = await Promise.all([
      waitForCounting(job, async () => upstreamJson<FruitJob>(
        await fetch(jobUrl, { headers: authHeaders, cache: 'no-store', signal }),
        'دریافت نتیجه شمارش میوه ممکن نشد',
      ), signal),
      evaluateCrop(),
    ])
    cancelCounting = undefined
    const merged = await fetch(`${analyticsBase}/api/v1/fruit-quality/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        quality: { ...quality, roi_crop_box: job.crop_box },
        counting_result: countingResult,
      }),
      signal,
    })
    const combined = fruitQualityResultSchema.safeParse(
      await upstreamJson(merged, 'ادغام نتیجه کیفیت و شمارش ممکن نشد'),
    )
    if (!combined.success) throw new Error('ساختار نتیجه ادغام‌شده معتبر نیست')
    const record = await analysisRecordService.recordQualitySafely({
      actor: { id: session.user.id, name: session.user.name },
      source: 'LIVE',
      target: { cameraId: camera.id, fieldId: camera.fieldId, marketId: camera.marketId, boothId: camera.boothId },
      result: combined.data,
    })
    return NextResponse.json({
      data: { jobId: job.id, countingResult, quality: combined.data, recordId: record?.id ?? null },
    })
  } catch (error) {
    stop.abort()
    if (cancelCounting) {
      try {
        const cancelled = await cancelCounting()
        if (!cancelled.ok) logger.warn({ status: cancelled.status }, 'parallel fruit counting cancellation rejected')
      } catch (cancelError) {
        logger.warn({ err: cancelError }, 'failed to cancel parallel fruit counting')
      }
    }
    if (error instanceof PermissionError || error instanceof ScopeError) return forbidden()
    logger.error({ err: error }, 'parallel fruit analysis failed')
    return serverError(error instanceof Error ? error.message : 'پردازش موازی تحلیل میوه ممکن نشد')
  }
}
