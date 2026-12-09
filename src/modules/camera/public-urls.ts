// Browser-facing URLs for a MediaMTX path. The backend talks to the Docker
// hostname `mediamtx`, while the admin's phone/browser must use the LAN address.

function publicHost(): string {
  const webrtc = process.env.NEXT_PUBLIC_MEDIAMTX_WEBRTC_URL
  if (webrtc) {
    try {
      return new URL(webrtc).hostname
    } catch {
      // Fall through to the browser host.
    }
  }
  if (typeof window !== 'undefined') return window.location.hostname
  return 'localhost'
}

function pathSuffix(path: string): string {
  return path.replace(/^\/+|\/+$/g, '')
}

/** RTMP ingest URL to paste into Larix Broadcaster. */
export function larixRtmpUrl(path: string): string {
  const configured = process.env.NEXT_PUBLIC_MEDIAMTX_RTMP_URL
  if (configured) return `${configured.replace(/\/+$/, '')}/${pathSuffix(path)}`
  return `rtmp://${publicHost()}:1935/${pathSuffix(path)}`
}

/** Public RTSP URL for VLC and manual checks. */
export function publicRtspUrl(path: string): string {
  const configured = process.env.NEXT_PUBLIC_MEDIAMTX_RTSP_URL
  if (configured) return `${configured.replace(/\/+$/, '')}/${pathSuffix(path)}`
  return `rtsp://${publicHost()}:8554/${pathSuffix(path)}`
}

export function webrtcPlaybackUrl(path: string): string | null {
  const base = process.env.NEXT_PUBLIC_MEDIAMTX_WEBRTC_URL
  if (!base) return null
  return `${base.replace(/\/+$/, '')}/${pathSuffix(path)}/whep`
}

export function hlsPlaybackUrl(path: string): string | null {
  const base = process.env.NEXT_PUBLIC_MEDIAMTX_HLS_URL
  if (!base) return null
  return `${base.replace(/\/+$/, '')}/${pathSuffix(path)}/index.m3u8`
}
