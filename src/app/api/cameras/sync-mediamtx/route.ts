import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { forbidden, serverError, unauthorized } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import { cameraService } from '@/modules/camera/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Re-apply managed camera paths to MediaMTX. Control API changes are in-memory,
 * so this restores them after a MediaMTX restart.
 */
export async function POST() {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'update')
    const result = await cameraService.syncManagedPaths()
    return NextResponse.json({ data: result })
  } catch (e) {
    if (e instanceof PermissionError) return forbidden()
    return serverError()
  }
}
