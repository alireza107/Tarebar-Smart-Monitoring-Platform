import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import { forbidden, notFound, serverError, unauthorized, validationError } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import { assertCameraScope, ScopeError } from '@/lib/scope-guard'
import { logger } from '@/lib/logger'
import { serviceAuthHeaders } from '@/lib/service-token'
import { cameraService } from '@/modules/camera/service'
import { deriveAnalyticsRtspUrl } from '@/modules/camera/stream'
import type { Role } from '@/lib/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

const pointSchema = z.object({
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
})

const requestSchema = z.object({
  corners: z.array(pointSchema).length(4),
  palletType: z.string().min(1).max(60),
  palletWidthMm: z.number().positive().nullable().optional(),
  palletLengthMm: z.number().positive().nullable().optional(),
  allowUnsafeResize: z.boolean().default(false),
  maxCalibrationError: z.number().positive().default(3),
  minPalletOverlap: z.number().min(0).max(1).default(0.5),
  estimateFromMasks: z.boolean().default(false),
  detailLevel: z.enum(['summary', 'detailed']).default('detailed'),
  evaluatePerFruit: z.boolean().default(true),
  filterOutsideRoi: z.boolean().default(false),
})

type Params = { params: Promise<{ id: string }> }

type FruitInputPayload = {
  id: string
  width: number
  height: number
  preview_url: string
  allow_unsafe_resize?: boolean
}

/**
 * Start fruit sizing and fruit quality on one shared captured frame.
 *
 * The fruit service captures and normalizes the frame once. That exact JPEG is
 * then used by both models: the sizing job reads the stored captured frame and
 * the quality service receives the same bytes with the user's pallet polygon.
 */
export async function POST(req: NextRequest, { params }: Params) {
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
    if (!camera.streamUrl) {
      return NextResponse.json({ error: 'برای این دوربین آدرس استریم تنظیم نشده است' }, { status: 409 })
    }

    const fruitBase = (process.env.FRUIT_PIPELINE_API_URL ?? 'http://localhost:8010').replace(/\/+$/, '')
    const analyticsBase = (process.env.VIDEO_ANALYTICS_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')
    const authHeaders = serviceAuthHeaders(session.user)
    const request = parsed.data

    const inputResponse = await fetch(`${fruitBase}/api/v1/stream-inputs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        camera_id: camera.id,
        stream_url: deriveAnalyticsRtspUrl(camera.streamUrl),
        allow_unsafe_resize: request.allowUnsafeResize,
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const inputBody: unknown = await inputResponse.json().catch(() => null)
    if (!inputResponse.ok) {
      logger.warn({ cameraId: camera.id, status: inputResponse.status, result: inputBody }, 'parallel fruit frame capture rejected')
      return NextResponse.json(
        { error: 'دریافت فریم مشترک برای پردازش موازی ممکن نشد', detail: inputBody },
        { status: inputResponse.status },
      )
    }
    const input = (inputBody as { data?: FruitInputPayload } | null)?.data
    if (!input?.id || !input.preview_url) {
      return NextResponse.json({ error: 'پاسخ سرویس میوه فریم معتبری برنگرداند' }, { status: 502 })
    }

    const previewResponse = await fetch(`${fruitBase}${input.preview_url}`, {
      headers: authHeaders,
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    })
    if (!previewResponse.ok) {
      logger.warn({ cameraId: camera.id, status: previewResponse.status }, 'parallel fruit frame preview unavailable')
      return NextResponse.json({ error: 'خواندن فریم مشترک برای پردازش موازی ممکن نشد' }, { status: 502 })
    }
    const previewBytes = new Uint8Array(await previewResponse.arrayBuffer())

    const jobResponse = await fetch(`${fruitBase}/api/v1/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        input_id: input.id,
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
        resize_to_calibration: true,
        allow_unsafe_resize: request.allowUnsafeResize,
        use_captured_frame: true,
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const jobBody: unknown = await jobResponse.json().catch(() => null)
    if (!jobResponse.ok) {
      logger.warn({ cameraId: camera.id, status: jobResponse.status, result: jobBody }, 'parallel fruit sizing job rejected')
      return NextResponse.json(
        { error: 'شروع تحلیل میوه در حالت موازی ممکن نشد', detail: jobBody },
        { status: jobResponse.status },
      )
    }

    const form = new FormData()
    form.set('media', new Blob([previewBytes], { type: 'image/jpeg' }), 'parallel-frame.jpg')
    form.set('num_frames', '1')
    form.set('roi_polygon', JSON.stringify(request.corners.map(point => [point.x, point.y])))
    form.set('evaluate_per_fruit', String(request.evaluatePerFruit))
    form.set('filter_outside_roi', String(request.filterOutsideRoi))
    // The parallel mode keeps both models resident; the caller decides when to release.
    form.set('release_gpu_after', 'false')

    const qualityResponse = await fetch(`${analyticsBase}/api/v1/fruit-quality`, {
      method: 'POST',
      headers: authHeaders,
      body: form,
      cache: 'no-store',
      signal: AbortSignal.timeout(300_000),
    })
    const qualityBody: unknown = await qualityResponse.json().catch(() => null)
    if (!qualityResponse.ok) {
      const job = (jobBody as { data?: { id?: string } } | null)?.data
      if (job?.id) {
        await fetch(`${fruitBase}/api/v1/jobs/${job.id}/cancel`, {
          method: 'POST',
          headers: authHeaders,
          signal: AbortSignal.timeout(5_000),
        }).catch(() => null)
      }
      logger.warn({ cameraId: camera.id, status: qualityResponse.status, result: qualityBody }, 'parallel fruit quality rejected')
      return NextResponse.json(
        { error: 'ارزیابی کیفیت در حالت موازی ممکن نشد', detail: qualityBody },
        { status: qualityResponse.status },
      )
    }

    return NextResponse.json({
      data: {
        input,
        job: (jobBody as { data?: unknown } | null)?.data,
        quality: (qualityBody as { data?: unknown } | null)?.data,
      },
    }, { status: 202 })
  } catch (error) {
    if (error instanceof PermissionError || error instanceof ScopeError) return forbidden()
    logger.error({ err: error }, 'failed to start parallel fruit analysis')
    return serverError('شروع پردازش موازی تحلیل میوه ممکن نشد')
  }
}
