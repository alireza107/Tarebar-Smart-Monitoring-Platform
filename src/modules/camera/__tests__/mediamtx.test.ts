import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mediaMtxPathConfig,
  mediaMtxPathExists,
  removeMediaMtxPath,
  upsertMediaMtxPath,
} from '../mediamtx'

const ORIGINAL_API = process.env.MEDIAMTX_API_URL
const fetchMock = vi.fn()

beforeEach(() => {
  process.env.MEDIAMTX_API_URL = 'http://mediamtx:9997/'
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  process.env.MEDIAMTX_API_URL = ORIGINAL_API
})

describe('MediaMTX Control API client', () => {
  it('builds publisher and RTSP path configurations', () => {
    expect(
      mediaMtxPathConfig({ sourceType: 'PUSH', sourceUrl: null, sourceOnDemand: true }),
    ).toMatchObject({ source: 'publisher', sourceOnDemand: false, overridePublisher: true })

    expect(
      mediaMtxPathConfig({
        sourceType: 'RTSP',
        sourceUrl: 'rtsp://admin:pass@10.0.0.5/live',
        sourceOnDemand: true,
      }),
    ).toEqual({
      source: 'rtsp://admin:pass@10.0.0.5/live',
      sourceOnDemand: true,
      rtspTransport: 'tcp',
    })
  })

  it('returns false when the path is not configured', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }))
    await expect(mediaMtxPathExists('live/entrance-1')).resolves.toBe(false)
  })

  it('adds a new path, then patches it on the next call', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))

    await upsertMediaMtxPath('live/entrance-1', {
      sourceType: 'RTSP',
      sourceUrl: 'rtsp://admin:pass@10.0.0.5/live',
      sourceOnDemand: true,
    })
    await upsertMediaMtxPath('live/entrance-1', {
      sourceType: 'PUSH',
      sourceUrl: null,
      sourceOnDemand: true,
    })

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://mediamtx:9997/v3/config/paths/get/live/entrance-1',
    )
    expect(fetchMock.mock.calls[1][0]).toBe(
      'http://mediamtx:9997/v3/config/paths/add/live/entrance-1',
    )
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST' })
    expect(fetchMock.mock.calls[3][0]).toBe(
      'http://mediamtx:9997/v3/config/paths/patch/live/entrance-1',
    )
    expect(fetchMock.mock.calls[3][1]).toMatchObject({ method: 'PATCH' })
  })

  it('treats deleting a missing path as success', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }))
    await expect(removeMediaMtxPath('live/gone')).resolves.toBeUndefined()
  })

  it('surfaces Control API errors', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid source' }), { status: 400 }))

    await expect(
      upsertMediaMtxPath('live/bad', {
        sourceType: 'RTSP',
        sourceUrl: 'rtsp://bad',
        sourceOnDemand: true,
      }),
    ).rejects.toThrow('invalid source')
  })
})
