import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { forbidden, serverError, unauthorized } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import { fruitSamplingService } from '@/modules/fruit-sampling/service'
import type { Role } from '@/lib/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'read')
    const profiles = await fruitSamplingService.listProfiles(
      session.user.id,
      session.user.role as Role,
    )
    return NextResponse.json({ data: profiles })
  } catch (error) {
    if (error instanceof PermissionError) return forbidden()
    return serverError()
  }
}
