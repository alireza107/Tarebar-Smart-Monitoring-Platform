import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import { badRequest, forbidden, serverError, unauthorized, validationError } from '@/lib/api-responses'
import { checkPermission, PermissionError } from '@/lib/permissions'
import type { Role } from '@/lib/permissions'
import {
  cameraImportRowSchema,
  importCameras,
  importCamerasRequestSchema,
} from '@/modules/camera/import'
import { CameraImportFileError, parseCameraImportContent } from '@/modules/camera/import-file'

const rowsSchema = z
  .array(cameraImportRowSchema)
  .min(1, 'حداقل یک دوربین برای ورود لازم است')
  .max(1000, 'حداکثر ۱۰۰۰ دوربین در هر فایل مجاز است')

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Bulk camera import from a JSON/CSV file. Each row is created or updated
 * independently; MediaMTX paths are provisioned per camera.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'camera', 'create')

    const body = await req.json()
    const request = importCamerasRequestSchema.safeParse(body)
    if (!request.success) return validationError(request.error)

    let rawRows: unknown[]
    if (request.data.cameras?.length) {
      rawRows = request.data.cameras
    } else {
      try {
        rawRows = parseCameraImportContent(
          request.data.content ?? '',
          request.data.format,
        )
      } catch (error) {
        if (error instanceof CameraImportFileError) return badRequest(error.message)
        throw error
      }
    }

    const rows = rowsSchema.safeParse(rawRows)
    if (!rows.success) return validationError(rows.error)

    const result = await importCameras(rows.data, {
      id: session.user.id,
      role: session.user.role as Role,
    })
    return NextResponse.json({ data: result })
  } catch (e) {
    if (e instanceof PermissionError) return forbidden()
    return serverError()
  }
}
