import { logger } from '@/lib/logger'
import type { CameraSourceType } from './types'

const API_TIMEOUT_MS = 5_000

export class MediaMtxError extends Error {
  constructor(
    message: string,
    public status: number | null = null,
  ) {
    super(message)
    this.name = 'MediaMtxError'
  }
}

export interface MediaMtxPathInput {
  sourceType: CameraSourceType
  sourceUrl: string | null
  sourceOnDemand: boolean
}

/** MediaMTX Control API base URL. Override with MEDIAMTX_API_URL. */
export function mediaMtxApiBase(): string {
  return (
    process.env.MEDIAMTX_API_URL ??
    process.env.MEDIAMTX_INTERNAL_API_URL ??
    'http://localhost:9997'
  ).replace(/\/+$/, '')
}

function escapedPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

function pathConfigUrl(action: 'get' | 'add' | 'patch' | 'delete', path: string): string {
  return `${mediaMtxApiBase()}/v3/config/paths/${action}/${escapedPath(path)}`
}

async function readError(response: Response): Promise<string> {
  const text = await response.text().catch(() => '')
  if (!text) return `HTTP ${response.status}`
  try {
    const parsed = JSON.parse(text) as { error?: string }
    return parsed.error ?? text
  } catch {
    return text.slice(0, 300)
  }
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    })
  } catch (error) {
    throw new MediaMtxError(
      error instanceof Error ? `MediaMTX API در دسترس نیست: ${error.message}` : 'MediaMTX API در دسترس نیست',
    )
  }
}

/** Configuration MediaMTX needs for one dashboard-managed camera. */
export function mediaMtxPathConfig(input: MediaMtxPathInput): Record<string, unknown> {
  if (input.sourceType === 'RTSP') {
    return {
      source: input.sourceUrl,
      sourceOnDemand: input.sourceOnDemand,
      // TCP is the reliable default for IP cameras behind NAT/firewalls.
      rtspTransport: 'tcp',
    }
  }
  return {
    source: 'publisher',
    sourceOnDemand: false,
    overridePublisher: true,
  }
}

export async function mediaMtxPathExists(path: string): Promise<boolean> {
  const response = await request(pathConfigUrl('get', path), { method: 'GET' })
  if (response.status === 404) return false
  if (!response.ok) {
    throw new MediaMtxError(`خطا در خواندن مسیر MediaMTX: ${await readError(response)}`, response.status)
  }
  return true
}

/**
 * Create or update a path through the Control API.
 *
 * Control API changes live in MediaMTX memory only, so the dashboard also
 * re-applies every managed path after a restart (see syncManagedCameraPaths).
 */
export async function upsertMediaMtxPath(path: string, input: MediaMtxPathInput): Promise<void> {
  const exists = await mediaMtxPathExists(path)
  const body = JSON.stringify(mediaMtxPathConfig(input))
  const response = exists
    ? await request(pathConfigUrl('patch', path), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
    : await request(pathConfigUrl('add', path), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      })

  if (!response.ok) {
    const action = exists ? 'به‌روزرسانی' : 'ایجاد'
    throw new MediaMtxError(
      `خطا در ${action} مسیر MediaMTX: ${await readError(response)}`,
      response.status,
    )
  }
}

export async function removeMediaMtxPath(path: string): Promise<void> {
  const response = await request(pathConfigUrl('delete', path), { method: 'DELETE' })
  // A missing path is already in the desired state.
  if (response.status === 404) return
  if (!response.ok) {
    throw new MediaMtxError(`خطا در حذف مسیر MediaMTX: ${await readError(response)}`, response.status)
  }
}

/** Best-effort removal used by delete/rollback paths. */
export async function removeMediaMtxPathSafe(path: string | null | undefined): Promise<void> {
  if (!path) return
  try {
    await removeMediaMtxPath(path)
  } catch (error) {
    logger.warn({ err: error, path }, 'failed to remove MediaMTX path')
  }
}
