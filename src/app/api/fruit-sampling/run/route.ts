import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import { forbidden, serverError, unauthorized, validationError } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import { ScopeError } from '@/lib/scope-guard'
import { logger } from '@/lib/logger'
import { fruitSamplingService } from '@/modules/fruit-sampling/service'
import type { Role } from '@/lib/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 600

const requestSchema = z.object({ cameraId: z.string().min(1) })

/** Manual "sample now" for one camera; it does not change the schedule. */
export async function POST(req: NextRequest) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'update')
    const parsed = requestSchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) return validationError(parsed.error)
    const result = await fruitSamplingService.runNow(
      session.user.id,
      session.user.role as Role,
      parsed.data.cameraId,
    )
    return NextResponse.json({ data: result }, { status: result.ok ? 200 : 502 })
  } catch (error) {
    if (error instanceof PermissionError || error instanceof ScopeError) return forbidden()
    if (error instanceof Error && error.message) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    logger.error({ err: error }, 'manual fruit sampling failed')
    return serverError()
  }
}
