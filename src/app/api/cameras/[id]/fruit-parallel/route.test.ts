import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

const { recordQuality } = vi.hoisted(() => ({
  recordQuality: vi.fn<(record: unknown) => Promise<{ id: string }>>().mockResolvedValue({ id: 'quality-record' }),
}))

vi.mock('@/lib/auth', () => ({ auth: async () => ({ user: { id: 'user', role: 'ADMIN' } }) }))
vi.mock('@/lib/permissions', () => ({ checkPermission: vi.fn(), PermissionError: class extends Error {} }))
vi.mock('@/lib/scope-guard', () => ({ assertCameraScope: vi.fn(), ScopeError: class extends Error {} }))
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }))
vi.mock('@/modules/camera/service', () => ({
  cameraService: { getById: async (id: string) => ({ id, fieldId: 'field' }) },
}))
vi.mock('@/modules/analysis-records/service', () => ({
  analysisRecordService: { recordQualitySafely: recordQuality },
}))

const job = {
  id: 'sizing-job', status: 'queued', camera_id: 'camera-a', input_id: 'annotated-frame',
  crop_box: [10, 20, 200, 300],
}
const quality = {
  has_fruit: true, label: 'تازه', freshness_score: 80, confidence: 90,
  distribution: { fresh: 100, middle: 0, rotten: 0 },
  fruit_count_estimate: 1, summary_fa: 'سالم', frame_count: 1, inference_seconds: 2,
}
const counting = { job_id: job.id, frames: [] }

function run() {
  const request = new NextRequest('http://localhost/api/cameras/camera-a/fruit-parallel', {
    method: 'POST',
    body: JSON.stringify({
      inputId: 'annotated-frame',
      palletType: 'standard_large',
      corners: [{ x: 10, y: 20 }, { x: 200, y: 20 }, { x: 200, y: 300 }, { x: 10, y: 300 }],
    }),
  })
  return POST(request, { params: Promise.resolve({ id: 'camera-a' }) })
}

describe('combined live fruit analysis', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('sends the stored crop to quality and saves a single merged result after counting', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/v1/jobs')) {
        expect(JSON.parse(init?.body as string)).toMatchObject({
          input_id: 'annotated-frame', camera_id: 'camera-a', use_captured_frame: true, crop_to_pallet: true,
        })
        return Response.json({ data: job })
      }
      if (url.endsWith('/artifacts/pallet_crop.png')) return new Response('stored crop', { headers: { 'Content-Type': 'image/png' } })
      if (url.endsWith('/api/v1/fruit-quality')) {
        const form = init?.body as FormData
        expect(await (form.get('media') as Blob).text()).toBe('stored crop')
        expect(form.has('roi_polygon')).toBe(false)
        return Response.json({ data: quality })
      }
      if (url.endsWith('/api/v1/jobs/sizing-job')) return Response.json({ data: { ...job, status: 'completed', result: counting } })
      if (url.endsWith('/api/v1/fruit-quality/merge')) {
        expect(JSON.parse(init?.body as string)).toEqual({
          quality: { ...quality, roi_crop_box: job.crop_box }, counting_result: counting,
        })
        return Response.json({ data: quality })
      }
      throw new Error(`Unexpected URL ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const response = run()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/api/v1/fruit-quality'))).toBe(true)
    expect(recordQuality).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1500)
    const result = await response
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({
      data: { jobId: job.id, countingResult: counting, quality, recordId: 'quality-record' },
    })
    expect(recordQuality).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      target: expect.objectContaining({ cameraId: 'camera-a' }),
    }))
  })

  it('cancels counting when the quality request throws', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/v1/jobs')) return Response.json({ data: job })
      if (url.endsWith('/artifacts/pallet_crop.png')) return new Response('stored crop')
      if (url.endsWith('/api/v1/fruit-quality')) throw new DOMException('Timed out', 'TimeoutError')
      if (url.endsWith('/api/v1/jobs/sizing-job/cancel')) return new Response(null, { status: 202 })
      throw new Error(`Unexpected URL ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    expect((await run()).status).toBe(500)
    expect(fetchMock.mock.calls.at(-1)?.[0]).toMatch(/\/api\/v1\/jobs\/sizing-job\/cancel$/)
    expect(recordQuality).not.toHaveBeenCalled()
  })

  it('rejects a mismatched job before sending its crop or recording results', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/v1/jobs')) return Response.json({ data: { ...job, camera_id: 'camera-b' } })
      if (url.endsWith('/api/v1/jobs/sizing-job/cancel')) return new Response(null, { status: 202 })
      throw new Error(`Unexpected URL ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    expect((await run()).status).toBe(500)
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/v1/jobs', '/api/v1/jobs/sizing-job/cancel',
    ])
    expect(recordQuality).not.toHaveBeenCalled()
  })
})
