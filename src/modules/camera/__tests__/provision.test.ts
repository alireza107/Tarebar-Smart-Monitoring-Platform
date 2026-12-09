import { afterEach, describe, expect, it } from 'vitest'
import {
  normalizeMediamtxPath,
  pathFromStreamUrl,
  pathVariant,
  streamUrlForPath,
  suggestMediamtxPath,
} from '../provision'

const ORIGINAL_RTSP = process.env.MEDIAMTX_RTSP_URL

afterEach(() => {
  process.env.MEDIAMTX_RTSP_URL = ORIGINAL_RTSP
})

describe('MediaMTX path provisioning', () => {
  it('normalizes slashes and accepts nested paths', () => {
    expect(normalizeMediamtxPath('/live/entrance-1/')).toBe('live/entrance-1')
  })

  it('rejects unsafe or non-ASCII paths', () => {
    expect(() => normalizeMediamtxPath('')).toThrow()
    expect(() => normalizeMediamtxPath('live/../camera')).toThrow()
    expect(() => normalizeMediamtxPath('live//camera')).toThrow()
    expect(() => normalizeMediamtxPath('دوربین')).toThrow()
  })

  it('suggests a readable ASCII path and falls back for Persian names', () => {
    expect(suggestMediamtxPath('Entrance Camera')).toBe('live/entrance-camera')
    expect(suggestMediamtxPath('دوربین ورودی')).toBe('live/camera')
  })

  it('adds a suffix only for later attempts', () => {
    expect(pathVariant('live/camera', 0)).toBe('live/camera')
    expect(pathVariant('live/camera', 1)).toMatch(/^live\/camera-[a-f0-9]{6}$/)
  })

  it('builds the internal RTSP URL from the configured base', () => {
    process.env.MEDIAMTX_RTSP_URL = 'rtsp://mediamtx:8554/'
    expect(streamUrlForPath('live/entrance-1')).toBe(
      'rtsp://mediamtx:8554/live/entrance-1',
    )
  })

  it('extracts the path from a legacy stream URL', () => {
    expect(pathFromStreamUrl('rtsp://localhost:8554/mobile-1')).toBe('mobile-1')
    expect(pathFromStreamUrl(null)).toBeNull()
  })
})
