import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../repository', () => ({
  cameraRepository: {
    findAll: vi.fn(),
    findByFieldIds: vi.fn(),
    findByMarketIds: vi.fn(),
    findById: vi.fn(),
    findByMediamtxPath: vi.fn(),
    findActiveByNameAndLocation: vi.fn(),
    findManaged: vi.fn(),
    getSnapshot: vi.fn(),
    updateSnapshot: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    softDelete: vi.fn(),
    getUserFieldIds: vi.fn(),
    getUserMarketIds: vi.fn(),
  },
}))

vi.mock('../mediamtx', () => ({
  MediaMtxError: class MediaMtxError extends Error {},
  mediaMtxPathExists: vi.fn(),
  upsertMediaMtxPath: vi.fn(),
  removeMediaMtxPathSafe: vi.fn(),
}))

import { cameraService, CameraServiceError } from '../service'
import { cameraRepository } from '../repository'
import {
  mediaMtxPathExists,
  removeMediaMtxPathSafe,
  upsertMediaMtxPath,
} from '../mediamtx'

const repo = vi.mocked(cameraRepository)
const upsert = vi.mocked(upsertMediaMtxPath)
const pathExists = vi.mocked(mediaMtxPathExists)
const remove = vi.mocked(removeMediaMtxPathSafe)

const camera = {
  id: 'cam1',
  name: 'Entrance',
  streamUrl: 'rtsp://mediamtx:8554/live/entrance',
  status: 'UNKNOWN',
  sourceType: 'RTSP',
  sourceUrl: 'rtsp://admin:pass@10.0.0.5/live',
  mediamtxPath: 'live/entrance',
  sourceOnDemand: true,
  fieldId: null,
  marketId: null,
  boothId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MEDIAMTX_RTSP_URL = 'rtsp://mediamtx:8554'
  pathExists.mockResolvedValue(false)
  upsert.mockResolvedValue(undefined)
  remove.mockResolvedValue(undefined)
  repo.findByMediamtxPath.mockResolvedValue(null)
  repo.create.mockResolvedValue(camera as never)
  repo.update.mockResolvedValue(camera as never)
})

describe('cameraService provisioning', () => {
  it('creates an RTSP camera path and stores the internal stream URL', async () => {
    await cameraService.create({
      name: 'Entrance',
      streamUrl: '',
      status: 'UNKNOWN',
      sourceType: 'RTSP',
      sourceUrl: 'rtsp://admin:pass@10.0.0.5/live',
      path: 'live/entrance',
      sourceOnDemand: true,
    })

    expect(upsert).toHaveBeenCalledWith('live/entrance', {
      sourceType: 'RTSP',
      sourceUrl: 'rtsp://admin:pass@10.0.0.5/live',
      sourceOnDemand: true,
    })
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        streamUrl: 'rtsp://mediamtx:8554/live/entrance',
        mediamtxPath: 'live/entrance',
        sourceType: 'RTSP',
      }),
    )
  })

  it('generates a path for a push camera when one is not supplied', async () => {
    await cameraService.create({
      name: 'Entrance Camera',
      streamUrl: '',
      status: 'UNKNOWN',
      sourceType: 'PUSH',
      sourceOnDemand: true,
    })

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        streamUrl: 'rtsp://mediamtx:8554/live/entrance-camera',
        mediamtxPath: 'live/entrance-camera',
        sourceType: 'PUSH',
        sourceUrl: null,
      }),
    )
  })

  it('rejects a path that already belongs to another camera', async () => {
    repo.findByMediamtxPath.mockResolvedValue({ id: 'other' } as never)

    await expect(
      cameraService.create({
        name: 'Entrance',
        streamUrl: '',
        status: 'UNKNOWN',
        sourceType: 'PUSH',
        path: 'live/entrance',
        sourceOnDemand: true,
      }),
    ).rejects.toBeInstanceOf(CameraServiceError)
  })

  it('moves an edited camera to a new path and removes the old one', async () => {
    repo.findById.mockResolvedValue(camera as never)
    repo.findByMediamtxPath.mockResolvedValue(null)

    await cameraService.update('cam1', {
      name: 'Entrance renovated',
      sourceType: 'PUSH',
      path: 'live/entrance-2',
      sourceOnDemand: true,
    })

    expect(upsert).toHaveBeenCalledWith('live/entrance-2', {
      sourceType: 'PUSH',
      sourceUrl: null,
      sourceOnDemand: true,
    })
    expect(remove).toHaveBeenCalledWith('live/entrance')
  })

  it('keeps a legacy static path untouched until its source changes', async () => {
    repo.findById.mockResolvedValue({
      ...camera,
      mediamtxPath: null,
      streamUrl: 'rtsp://mediamtx:8554/camera',
      sourceType: 'PUSH',
      sourceUrl: null,
    } as never)

    await cameraService.update('cam1', {
      name: 'Legacy renamed',
      sourceType: 'PUSH',
      path: 'camera',
      sourceOnDemand: true,
    })

    expect(upsert).not.toHaveBeenCalled()
    expect(repo.update).toHaveBeenCalledWith(
      'cam1',
      expect.objectContaining({
        mediamtxPath: null,
        streamUrl: 'rtsp://mediamtx:8554/camera',
      }),
    )
  })

  it('removes the MediaMTX path on delete', async () => {
    repo.findById.mockResolvedValue(camera as never)

    await cameraService.delete('cam1')

    expect(repo.softDelete).toHaveBeenCalledWith('cam1')
    expect(remove).toHaveBeenCalledWith('live/entrance')
  })
})
