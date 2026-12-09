import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { unauthorized, forbidden, notFound, validationError, serverError } from '@/lib/api-responses'
import { checkPermission, hasPermission, PermissionError } from '@/lib/permissions'
import { assertCameraScope, ScopeError } from '@/lib/scope-guard'
import { cameraService, CameraServiceError } from '@/modules/camera/service'
import { CameraProvisionError } from '@/modules/camera/provision'
import { updateCameraSchema } from '@/modules/camera/schema'
import { redactStreamCredentials } from '@/modules/camera/stream'
import type { Role } from '@/lib/permissions'

type Params = { params: Promise<{ id: string }> }

function serviceErrorResponse(error: CameraServiceError) {
  if (error.kind === 'conflict') {
    return NextResponse.json({ error: error.message, code: 'CONFLICT' }, { status: 409 })
  }
  if (error.kind === 'upstream') {
    return NextResponse.json({ error: error.message, code: 'UPSTREAM_ERROR' }, { status: 502 })
  }
  return NextResponse.json({ error: error.message, code: 'BAD_REQUEST' }, { status: 400 })
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'read')
    const { id } = await params
    const camera = await cameraService.getById(id)
    if (!camera) return notFound()
    const role = session.user.role as Role
    await assertCameraScope(session.user.id, role, camera)
    const data = hasPermission(role, 'camera', 'update')
      ? camera
      : {
          ...camera,
          streamUrl: redactStreamCredentials(camera.streamUrl),
          sourceUrl: null,
        }
    return NextResponse.json({ data })
  } catch (e) {
    if (e instanceof PermissionError || e instanceof ScopeError) return forbidden()
    return serverError()
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'update')
    const { id } = await params
    const existing = await cameraService.getById(id)
    if (!existing) return notFound()
    // Verify user can access the existing camera's location
    await assertCameraScope(session.user.id, session.user.role as Role, {
      fieldId: existing.fieldId,
      marketId: existing.marketId,
      boothId: existing.boothId,
    })
    const body = await req.json()
    const parsed = updateCameraSchema.safeParse(body)
    if (!parsed.success) return validationError(parsed.error)
    // Verify the new location is also in scope
    await assertCameraScope(session.user.id, session.user.role as Role, {
      fieldId: parsed.data.fieldId ?? null,
      marketId: parsed.data.marketId ?? null,
      boothId: parsed.data.boothId ?? null,
    })
    const camera = await cameraService.update(id, parsed.data)
    return NextResponse.json({ data: camera })
  } catch (e) {
    if (e instanceof PermissionError || e instanceof ScopeError) return forbidden()
    if (e instanceof CameraServiceError) return serviceErrorResponse(e)
    if (e instanceof CameraProvisionError) {
      return NextResponse.json({ error: e.message, code: 'BAD_REQUEST' }, { status: 400 })
    }
    return serverError()
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'delete')
    const { id } = await params
    const existing = await cameraService.getById(id)
    if (!existing) return notFound()
    await assertCameraScope(session.user.id, session.user.role as Role, {
      fieldId: existing.fieldId,
      marketId: existing.marketId,
      boothId: existing.boothId,
    })
    await cameraService.delete(id)
    return new NextResponse(null, { status: 204 })
  } catch (e) {
    if (e instanceof PermissionError || e instanceof ScopeError) return forbidden()
    return serverError()
  }
}
