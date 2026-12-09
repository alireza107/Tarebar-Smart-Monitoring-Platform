import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { unauthorized, forbidden, validationError, serverError } from '@/lib/api-responses'
import { checkPermission, hasPermission, PermissionError } from '@/lib/permissions'
import { assertCameraScope, ScopeError } from '@/lib/scope-guard'
import { cameraService, CameraServiceError } from '@/modules/camera/service'
import { CameraProvisionError } from '@/modules/camera/provision'
import { createCameraSchema } from '@/modules/camera/schema'
import { redactStreamCredentials } from '@/modules/camera/stream'
import type { Role } from '@/lib/permissions'

function serviceErrorResponse(error: CameraServiceError) {
  if (error.kind === 'conflict') {
    return NextResponse.json({ error: error.message, code: 'CONFLICT' }, { status: 409 })
  }
  if (error.kind === 'upstream') {
    return NextResponse.json({ error: error.message, code: 'UPSTREAM_ERROR' }, { status: 502 })
  }
  return NextResponse.json({ error: error.message, code: 'BAD_REQUEST' }, { status: 400 })
}

export async function GET() {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'read')
    const role = session.user.role as Role
    const cameras = await cameraService.getAll(session.user.id, role)
    // Stream and source credentials are only needed by roles that can edit a
    // camera. Read-only roles still get the playback path.
    const canEdit = hasPermission(role, 'camera', 'update')
    const data = cameras.map(camera => ({
      ...camera,
      streamUrl: canEdit ? camera.streamUrl : redactStreamCredentials(camera.streamUrl),
      sourceUrl: canEdit ? camera.sourceUrl : null,
    }))
    return NextResponse.json({ data })
  } catch (e) {
    if (e instanceof PermissionError) return forbidden()
    return serverError()
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'create')
    const body = await req.json()
    const parsed = createCameraSchema.safeParse(body)
    if (!parsed.success) return validationError(parsed.error)
    await assertCameraScope(session.user.id, session.user.role as Role, {
      fieldId: parsed.data.fieldId,
      marketId: parsed.data.marketId,
      boothId: parsed.data.boothId,
    })
    const camera = await cameraService.create(parsed.data)
    return NextResponse.json({ data: camera }, { status: 201 })
  } catch (e) {
    if (e instanceof PermissionError || e instanceof ScopeError) return forbidden()
    if (e instanceof CameraServiceError) return serviceErrorResponse(e)
    if (e instanceof CameraProvisionError) {
      return NextResponse.json({ error: e.message, code: 'BAD_REQUEST' }, { status: 400 })
    }
    return serverError()
  }
}
