import { db } from '@/lib/db'
import type { CreateCameraDto, UpdateCameraDto } from './schema'

const include = {
  field:  { select: { id: true, name: true } },
  market: { select: { id: true, name: true } },
  booth:  { select: { id: true, number: true } },
  _count: { select: { regions: { where: { deletedAt: null } } } },
  regions: {
    where: { deletedAt: null, region: { deletedAt: null } },
    select: { region: { select: { type: true } } },
  },
} as const

// The snapshot is a base64 JPEG data URL and can be tens/hundreds of KB —
// keep it out of list/detail responses that don't need it.
const omitSnapshot = { snapshotDataUrl: true, snapshotUpdatedAt: true } as const

export interface CameraCreateData
  extends Omit<CreateCameraDto, 'streamUrl' | 'sourceUrl' | 'path'> {
  streamUrl?: string | null
  sourceUrl?: string | null
  mediamtxPath?: string | null
}

export interface CameraUpdateData
  extends Omit<UpdateCameraDto, 'streamUrl' | 'sourceUrl'> {
  streamUrl?: string | null
  sourceUrl?: string | null
  mediamtxPath?: string | null
}

export const cameraRepository = {
  findAll: () =>
    db.camera.findMany({
      where: { deletedAt: null },
      include,
      omit: omitSnapshot,
      orderBy: { createdAt: 'desc' },
    }),

  findByFieldIds: (fieldIds: string[]) =>
    db.camera.findMany({
      // A camera belongs to a field directly, through its market, or through
      // its booth's market.
      where: {
        deletedAt: null,
        OR: [
          { fieldId: { in: fieldIds } },
          { market: { fieldId: { in: fieldIds } } },
          { booth: { market: { fieldId: { in: fieldIds } } } },
        ],
      },
      include,
      omit: omitSnapshot,
      orderBy: { createdAt: 'desc' },
    }),

  findByMarketIds: (marketIds: string[]) =>
    db.camera.findMany({
      where: {
        deletedAt: null,
        OR: [
          { marketId: { in: marketIds } },
          { booth: { marketId: { in: marketIds } } },
        ],
      },
      include,
      omit: omitSnapshot,
      orderBy: { createdAt: 'desc' },
    }),

  findById: (id: string) =>
    db.camera.findFirst({ where: { id, deletedAt: null }, include, omit: omitSnapshot }),

  findByMediamtxPath: (mediamtxPath: string) =>
    db.camera.findFirst({
      where: { mediamtxPath, deletedAt: null },
      include,
      omit: omitSnapshot,
    }),

  findActiveByNameAndLocation: (
    name: string,
    location: { fieldId: string | null; marketId: string | null; boothId: string | null },
  ) =>
    db.camera.findFirst({
      where: {
        deletedAt: null,
        name,
        fieldId: location.fieldId,
        marketId: location.marketId,
        boothId: location.boothId,
      },
      select: { id: true },
    }),

  findManaged: () =>
    db.camera.findMany({
      where: { deletedAt: null, mediamtxPath: { not: null } },
      select: {
        id: true,
        name: true,
        mediamtxPath: true,
        sourceType: true,
        sourceUrl: true,
        sourceOnDemand: true,
      },
      orderBy: { createdAt: 'asc' },
    }),

  getSnapshot: (id: string) =>
    db.camera.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, snapshotDataUrl: true, snapshotUpdatedAt: true },
    }),

  updateSnapshot: (id: string, dataUrl: string) =>
    db.camera.update({
      where: { id },
      data: { snapshotDataUrl: dataUrl, snapshotUpdatedAt: new Date() },
      select: { id: true, snapshotUpdatedAt: true },
    }),

  create: (data: CameraCreateData) =>
    db.camera.create({
      data: {
        name: data.name,
        streamUrl: data.streamUrl || null,
        status: data.status,
        sourceType: data.sourceType,
        sourceUrl: data.sourceUrl || null,
        mediamtxPath: data.mediamtxPath || null,
        sourceOnDemand: data.sourceOnDemand ?? true,
        fieldId: data.fieldId || null,
        marketId: data.marketId || null,
        boothId: data.boothId || null,
      },
      include,
    }),

  update: (id: string, data: CameraUpdateData) =>
    db.camera.update({
      where: { id },
      data: {
        name: data.name,
        streamUrl: data.streamUrl === '' ? null : data.streamUrl,
        status: data.status,
        sourceType: data.sourceType,
        sourceUrl: data.sourceUrl === '' ? null : data.sourceUrl,
        mediamtxPath: data.mediamtxPath,
        sourceOnDemand: data.sourceOnDemand,
        fieldId: data.fieldId,
        marketId: data.marketId,
        boothId: data.boothId,
      },
      include,
    }),

  softDelete: (id: string) =>
    db.camera.update({
      where: { id },
      // Release the path immediately so a new camera can reuse it.
      data: { deletedAt: new Date(), mediamtxPath: null },
    }),

  getUserFieldIds: (userId: string) =>
    db.userScope
      .findMany({ where: { userId, scopeType: 'FIELD' }, select: { fieldId: true } })
      .then(scopes => scopes.map(s => s.fieldId).filter((id): id is string => id !== null)),

  getUserMarketIds: (userId: string) =>
    db.userScope
      .findMany({ where: { userId, scopeType: 'MARKET' }, select: { marketId: true } })
      .then(scopes => scopes.map(s => s.marketId).filter((id): id is string => id !== null)),
}
