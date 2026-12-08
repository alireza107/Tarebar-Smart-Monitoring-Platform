import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { serverError, validationError } from '@/lib/api-responses'
import { logger } from '@/lib/logger'
import { fruitSamplingService } from '@/modules/fruit-sampling/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Internal callback from the video_analytics fruit worker.
 *
 * The worker owns cadence, SAM, VLM and artifact policy; this endpoint owns the
 * Prisma rows. It is authenticated with a shared secret, never with a user
 * session, because no user is in the loop of a scheduled run.
 */
const countSchema = z
  .object({
    fruit_count: z.number().nullable().optional(),
    processed_frames: z.number().optional(),
    total_observations: z.number().optional(),
    measurement_mode: z.string().nullable().optional(),
    size_statistics: z.record(z.string(), z.unknown()).nullable().optional(),
    preview_url: z.string().nullable().optional(),
    service_job_id: z.string().optional(),
  })
  .passthrough()

const finishSchema = z.object({
  status: z.enum(['SUCCEEDED', 'FAILED']),
  startedAt: z.string().optional(),
  finishedAt: z.string(),
  count: countSchema.nullable().optional(),
  quality: z.record(z.string(), z.unknown()).nullable().optional(),
  countArtifactRef: z.string().nullable().optional(),
  qualityArtifactRef: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
})

function authorized(req: NextRequest): boolean {
  const secret = process.env.FRUIT_SAMPLING_FINISH_SECRET?.trim()
  if (!secret) return false
  const provided = req.headers.get('x-sampling-secret') ?? ''
  const left = Buffer.from(provided)
  const right = Buffer.from(secret)
  return left.length === right.length && timingSafeEqual(left, right)
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const { id } = await context.params
  const parsed = finishSchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return validationError(parsed.error)

  try {
    const result = await fruitSamplingService.finalizeRun(id, {
      status: parsed.data.status,
      startedAt: parsed.data.startedAt ?? parsed.data.finishedAt,
      finishedAt: parsed.data.finishedAt,
      count: parsed.data.count ?? null,
      quality: parsed.data.quality ?? null,
      countArtifactRef: parsed.data.countArtifactRef ?? null,
      qualityArtifactRef: parsed.data.qualityArtifactRef ?? null,
      error: parsed.data.error ?? null,
    })
    return NextResponse.json({ data: result })
  } catch (error) {
    logger.error({ err: error, runId: id }, 'fruit sampling finalize failed')
    return serverError(error instanceof Error ? error.message : 'ثبت نتیجه نمونه‌برداری ناموفق بود')
  }
}
