import { logger } from '@/lib/logger'
import { cameraRepository } from './repository'
import type { CreateCameraDto, UpdateCameraDto } from './schema'
import type { CameraSourceType } from './types'
import type { Role } from '@/lib/permissions'
import {
  normalizeMediamtxPath,
  pathFromStreamUrl,
  pathVariant,
  streamUrlForPath,
  suggestMediamtxPath,
} from './provision'
import {
  MediaMtxError,
  mediaMtxPathExists,
  removeMediaMtxPathSafe,
  upsertMediaMtxPath,
} from './mediamtx'

export class CameraServiceError extends Error {
  constructor(
    public kind: 'bad_request' | 'conflict' | 'upstream',
    message: string,
  ) {
    super(message)
    this.name = 'CameraServiceError'
  }
}

interface ManagedProvisioning {
  sourceType: CameraSourceType
  sourceUrl: string | null
  path: string
  sourceOnDemand: boolean
}

function isManagedCreate(data: CreateCameraDto): boolean {
  return Boolean(data.path || data.sourceUrl || data.sourceType)
}

function isManagedUpdate(existing: { mediamtxPath: string | null }, data: UpdateCameraDto): boolean {
  return Boolean(
    existing.mediamtxPath ||
      data.path !== undefined ||
      data.sourceType !== undefined ||
      data.sourceUrl !== undefined ||
      data.sourceOnDemand !== undefined,
  )
}

/** Find a free generated path, checking both the dashboard DB and MediaMTX. */
async function uniqueGeneratedPath(name: string): Promise<string> {
  const base = suggestMediamtxPath(name)
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = pathVariant(base, attempt)
    const usedByCamera = await cameraRepository.findByMediamtxPath(candidate)
    if (usedByCamera) continue
    try {
      if (await mediaMtxPathExists(candidate)) continue
    } catch (error) {
      // MediaMTX unavailable: a random suffix still makes a collision unlikely.
      logger.warn({ err: error }, 'cannot check MediaMTX path uniqueness')
      return candidate
    }
    return candidate
  }
  throw new CameraServiceError('conflict', 'مسیر استریم آزاد پیدا نشد؛ نام دیگری انتخاب کنید')
}

async function applyPath(provision: ManagedProvisioning, required: boolean): Promise<void> {
  try {
    await upsertMediaMtxPath(provision.path, {
      sourceType: provision.sourceType,
      sourceUrl: provision.sourceUrl,
      sourceOnDemand: provision.sourceOnDemand,
    })
  } catch (error) {
    if (required) {
      throw new CameraServiceError(
        'upstream',
        error instanceof MediaMtxError ? error.message : 'تنظیم مسیر MediaMTX ناموفق بود',
      )
    }
    // A pushed camera still works through MediaMTX `pathDefaults` / `all_others`.
    logger.warn(
      { err: error, path: provision.path },
      'MediaMTX path was not configured; relying on path defaults for publisher ingest',
    )
  }
}

export const cameraService = {
  getAll: async (userId: string, role: Role) => {
    if (role === 'FIELD_MANAGER') {
      const fieldIds = await cameraRepository.getUserFieldIds(userId)
      return cameraRepository.findByFieldIds(fieldIds)
    }
    if (role === 'MARKET_MANAGER') {
      const marketIds = await cameraRepository.getUserMarketIds(userId)
      return cameraRepository.findByMarketIds(marketIds)
    }
    return cameraRepository.findAll()
  },

  getById: (id: string) => cameraRepository.findById(id),

  getSnapshot: (id: string) => cameraRepository.getSnapshot(id),

  updateSnapshot: (id: string, dataUrl: string) => cameraRepository.updateSnapshot(id, dataUrl),

  create: async (data: CreateCameraDto) => {
    // Backward compatibility: a direct stream URL without provisioning fields
    // keeps the old behavior and does not touch the MediaMTX configuration.
    if (!isManagedCreate(data) || (data.streamUrl && !data.path && !data.sourceUrl)) {
      return cameraRepository.create(data)
    }

    const sourceType: CameraSourceType =
      data.sourceType ?? (data.sourceUrl ? 'RTSP' : 'PUSH')
    const sourceUrl = sourceType === 'RTSP' ? data.sourceUrl ?? null : null
    if (sourceType === 'RTSP' && !sourceUrl) {
      throw new CameraServiceError('bad_request', 'برای دوربین RTSP، آدرس دوربین الزامی است')
    }

    let path: string
    if (data.path) {
      path = normalizeMediamtxPath(data.path)
      const occupied = await cameraRepository.findByMediamtxPath(path)
      if (occupied) throw new CameraServiceError('conflict', 'این مسیر استریم قبلاً ثبت شده است')
      try {
        if (await mediaMtxPathExists(path)) {
          throw new CameraServiceError('conflict', 'این مسیر در MediaMTX تعریف شده است')
        }
      } catch (error) {
        if (error instanceof CameraServiceError) throw error
        logger.warn({ err: error, path }, 'cannot check explicit MediaMTX path')
      }
    } else {
      path = await uniqueGeneratedPath(data.name)
    }

    const provision: ManagedProvisioning = {
      sourceType,
      sourceUrl,
      path,
      sourceOnDemand: data.sourceOnDemand ?? true,
    }
    await applyPath(provision, sourceType === 'RTSP')

    try {
      return await cameraRepository.create({
        ...data,
        streamUrl: streamUrlForPath(path),
        sourceType,
        sourceUrl,
        mediamtxPath: path,
      })
    } catch (error) {
      await removeMediaMtxPathSafe(path)
      throw error
    }
  },

  update: async (id: string, data: UpdateCameraDto) => {
    const existing = await cameraRepository.findById(id)
    if (!existing) throw new CameraServiceError('bad_request', 'دوربین یافت نشد')

    if (!isManagedUpdate(existing, data)) {
      return cameraRepository.update(id, data)
    }

    const sourceType: CameraSourceType = data.sourceType ?? existing.sourceType
    const sourceOnDemand = data.sourceOnDemand ?? existing.sourceOnDemand
    const sourceUrl =
      sourceType === 'RTSP'
        ? data.sourceUrl !== undefined
          ? data.sourceUrl || null
          : existing.sourceUrl
        : null
    if (sourceType === 'RTSP' && !sourceUrl) {
      throw new CameraServiceError('bad_request', 'برای دوربین RTSP، آدرس دوربین الزامی است')
    }

    const sourceChanged =
      sourceType !== existing.sourceType ||
      sourceUrl !== existing.sourceUrl ||
      sourceOnDemand !== existing.sourceOnDemand

    const legacyPath = pathFromStreamUrl(existing.streamUrl)
    const requestedPath = data.path !== undefined ? data.path : existing.mediamtxPath ?? legacyPath
    const path = requestedPath
      ? normalizeMediamtxPath(requestedPath)
      : await uniqueGeneratedPath(data.name ?? existing.name)

    const pathChanged = path !== existing.mediamtxPath
    // A camera created before provisioning may point at a static path in
    // mediamtx.yml. Keep that static source untouched until the admin changes
    // the source type/URL or chooses a different path.
    const adoptingLegacyPath = !existing.mediamtxPath && path === legacyPath
    const keepLegacyUnmanaged = adoptingLegacyPath && !sourceChanged

    if (pathChanged) {
      const occupied = await cameraRepository.findByMediamtxPath(path)
      if (occupied && occupied.id !== id) {
        throw new CameraServiceError('conflict', 'این مسیر استریم قبلاً ثبت شده است')
      }
      if (!adoptingLegacyPath) {
        try {
          if (await mediaMtxPathExists(path)) {
            throw new CameraServiceError('conflict', 'این مسیر در MediaMTX تعریف شده است')
          }
        } catch (error) {
          if (error instanceof CameraServiceError) throw error
          logger.warn({ err: error, path }, 'cannot check explicit MediaMTX path')
        }
      }
    }

    const provision: ManagedProvisioning = { sourceType, sourceUrl, path, sourceOnDemand }
    const provisioningChanged = !keepLegacyUnmanaged && (pathChanged || sourceChanged)
    if (provisioningChanged) {
      await applyPath(provision, sourceType === 'RTSP')
    }

    const updated = await cameraRepository.update(id, {
      ...data,
      streamUrl: keepLegacyUnmanaged ? existing.streamUrl : streamUrlForPath(path),
      sourceType,
      sourceUrl,
      mediamtxPath: keepLegacyUnmanaged ? null : path,
      sourceOnDemand,
    })

    if (existing.mediamtxPath && existing.mediamtxPath !== path) {
      await removeMediaMtxPathSafe(existing.mediamtxPath)
    }
    return updated
  },

  delete: async (id: string) => {
    const existing = await cameraRepository.findById(id)
    await cameraRepository.softDelete(id)
    await removeMediaMtxPathSafe(existing?.mediamtxPath)
  },

  /**
   * Re-apply every managed path after a MediaMTX restart: Control API changes
   * are in-memory, so the configuration must be rebuilt from the database.
   */
  syncManagedPaths: async () => {
    const cameras = await cameraRepository.findManaged()
    const errors: { id: string; name: string; message: string }[] = []
    let synced = 0

    for (const camera of cameras) {
      if (!camera.mediamtxPath) continue
      try {
        await upsertMediaMtxPath(camera.mediamtxPath, {
          sourceType: camera.sourceType,
          sourceUrl: camera.sourceUrl,
          sourceOnDemand: camera.sourceOnDemand,
        })
        synced += 1
      } catch (error) {
        errors.push({
          id: camera.id,
          name: camera.name,
          message: error instanceof Error ? error.message : 'خطای نامشخص',
        })
      }
    }

    return { total: cameras.length, synced, failed: errors.length, errors }
  },
}
