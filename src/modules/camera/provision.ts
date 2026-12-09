import { streamPath } from './stream'

export class CameraProvisionError extends Error {
  constructor(
    public kind: 'bad_request' | 'conflict',
    message: string,
  ) {
    super(message)
    this.name = 'CameraProvisionError'
  }
}

/**
 * Normalize a user-supplied MediaMTX path.
 *
 * MediaMTX paths are URL segments: keep them ASCII so Larix, RTSP and the
 * Control API all address the same stream without escaping differences.
 */
export function normalizeMediamtxPath(raw: string): string {
  const path = raw.trim().replace(/^\/+|\/+$/g, '')
  if (!path) throw new CameraProvisionError('bad_request', 'مسیر استریم الزامی است')
  if (path.length > 200) {
    throw new CameraProvisionError('bad_request', 'مسیر استریم بیش از حد طولانی است')
  }
  if (!/^[A-Za-z0-9._~/-]+$/.test(path)) {
    throw new CameraProvisionError(
      'bad_request',
      'مسیر استریم فقط می‌تواند شامل حروف لاتین، رقم، خط تیره، نقطه و اسلش باشد',
    )
  }
  const segments = path.split('/')
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new CameraProvisionError('bad_request', 'مسیر استریم نامعتبر است')
  }
  return path
}

/** Turn a camera name into a stable, readable ASCII path. */
export function suggestMediamtxPath(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `live/${slug || 'camera'}`
}

/** Add a short suffix when a generated path is already taken. */
export function pathVariant(base: string, attempt: number): string {
  if (attempt === 0) return base
  return `${base}-${crypto.randomUUID().slice(0, 6)}`
}

export function mediaMtxRtspBase(): string {
  return (
    process.env.MEDIAMTX_RTSP_URL ??
    process.env.MEDIAMTX_INTERNAL_RTSP_URL ??
    'rtsp://localhost:8554'
  ).replace(/\/+$/, '')
}

/** Internal RTSP URL stored on the camera and handed to the CV service. */
export function streamUrlForPath(path: string): string {
  return `${mediaMtxRtspBase()}/${path}`
}

/** Path contained in a legacy camera stream URL, if any. */
export function pathFromStreamUrl(streamUrl: string | null | undefined): string | null {
  return streamPath(streamUrl)
}
