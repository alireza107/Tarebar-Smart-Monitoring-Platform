import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { forbidden, notFound, serverError, unauthorized, validationError } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import { assertCameraScope, ScopeError } from '@/lib/scope-guard'
import { cameraService } from '@/modules/camera/service'
import { fruitSamplingService } from '@/modules/fruit-sampling/service'
import { fruitProfileWriteSchema } from '@/modules/fruit-sampling/schema'
import type { Role } from '@/lib/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'read')
    const { id } = await params
    const camera = await cameraService.getById(id)
    if (!camera) return notFound()
    await assertCameraScope(session.user.id, session.user.role as Role, camera)
    return NextResponse.json({ data: await fruitSamplingService.getForCamera(id) })
  } catch (error) {
    if (error instanceof PermissionError || error instanceof ScopeError) return forbidden()
    return serverError()
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'update')
    const parsed = fruitProfileWriteSchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) return validationError(parsed.error)
    const { id } = await params
    const profile = await fruitSamplingService.saveProfile(
      session.user.id,
      session.user.role as Role,
      id,
      parsed.data,
    )
    return NextResponse.json({ data: profile })
  } catch (error) {
    if (error instanceof PermissionError || error instanceof ScopeError) return forbidden()
    if (error instanceof Error && error.message) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return serverError()
  }
}
