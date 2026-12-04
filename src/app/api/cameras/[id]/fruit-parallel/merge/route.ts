import { NextRequest, NextResponse } from 'next/server'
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

const requestSchema = z.object({
  quality: z.record(z.string(), z.unknown()),
  countingResult: z.record(z.string(), z.unknown()),
  filterOutsideRoi: z.boolean().default(false),
})

type Params = { params: Promise<{ id: string }> }

/** Merge the already-computed ROI verdict with the finished sizing result. */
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

    const analyticsBase = (process.env.VIDEO_ANALYTICS_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')
    const response = await fetch(`${analyticsBase}/api/v1/fruit-quality/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...serviceAuthHeaders(session.user) },
      body: JSON.stringify({
        quality: parsed.data.quality,
        counting_result: parsed.data.countingResult,
        filter_outside_roi: parsed.data.filterOutsideRoi,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    })
    const result: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      logger.warn({ cameraId: camera.id, status: response.status, result }, 'parallel fruit quality merge rejected')
      return NextResponse.json(
        { error: 'ادغام نتیجه کیفیت و شمارش ممکن نشد', detail: result },
        { status: response.status },
      )
    }

    const payload = result && typeof result === 'object' && 'data' in result ? (result as { data: unknown }).data : result
    const validated = fruitQualityResultSchema.safeParse(payload)
    const record = validated.success
      ? await analysisRecordService.recordQualitySafely({
          actor: { id: session.user.id, name: session.user.name },
          source: 'LIVE',
          target: { cameraId: camera.id, fieldId: camera.fieldId, marketId: camera.marketId, boothId: camera.boothId },
          result: validated.data,
        })
      : null
    if (!validated.success) {
      logger.warn({ cameraId: camera.id, issues: validated.error.issues.slice(0, 5) }, 'merged fruit quality result was not stored: unexpected shape')
    }
    return NextResponse.json({ data: payload, recordId: record?.id ?? null })
  } catch (error) {
    if (error instanceof PermissionError || error instanceof ScopeError) return forbidden()
    logger.error({ err: error }, 'failed to merge parallel fruit quality')
    return serverError('ادغام نتیجه کیفیت و شمارش ممکن نشد')
  }
}
