import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { forbidden, serverError, unauthorized } from '@/lib/api-responses'
import { logger } from '@/lib/logger'
import { fruitSamplingService } from '@/modules/fruit-sampling/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

/**
 * Drive the scheduler from an external cron. When FRUIT_SAMPLING_TICK_SECRET is
 * set the header must match; otherwise only a signed-in org admin may trigger
 * a tick (useful for "run now" during setup and debugging).
 */
async function tick(req: NextRequest) {
  const secret = process.env.FRUIT_SAMPLING_TICK_SECRET
  if (secret) {
    if (req.headers.get('x-sampling-secret') !== secret) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
  } else {
    const session = await auth()
    if (!session) return unauthorized()
    if (session.user.role !== 'ORG_ADMIN') return forbidden()
  }

  try {
    const limit = Math.max(1, Math.min(10, Number(req.nextUrl.searchParams.get('limit') ?? 1)))
    const results = await fruitSamplingService.tick(limit)
    return NextResponse.json({ data: { processed: results } })
  } catch (error) {
    logger.error({ err: error }, 'fruit sampling tick failed')
    return serverError(error instanceof Error ? error.message : 'اجرای زمان‌بند ناموفق بود')
  }
}

export async function POST(req: NextRequest) {
  return tick(req)
}

export async function GET(req: NextRequest) {
  return tick(req)
}
