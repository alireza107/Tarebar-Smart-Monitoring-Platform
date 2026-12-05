import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { forbidden, serverError, unauthorized, validationError } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import { fruitSamplingService } from '@/modules/fruit-sampling/service'
import { fruitSamplingReportQuerySchema } from '@/modules/fruit-sampling/schema'
import type { Role } from '@/lib/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'report', 'read')
    const parsed = fruitSamplingReportQuerySchema.safeParse(
      Object.fromEntries(req.nextUrl.searchParams.entries()),
    )
    if (!parsed.success) return validationError(parsed.error)
    const report = await fruitSamplingService.report(
      session.user.id,
      session.user.role as Role,
      parsed.data,
    )
    return NextResponse.json({ data: report })
  } catch (error) {
    if (error instanceof PermissionError) return forbidden()
    return serverError()
  }
}
