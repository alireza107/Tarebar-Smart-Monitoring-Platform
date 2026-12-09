import { z } from 'zod'
import { db } from '@/lib/db'
import { resolveLocation } from '@/lib/location'
import { assertLocationScope, ScopeError } from '@/lib/scope-guard'
import type { Role } from '@/lib/permissions'
import { cameraRepository } from './repository'
import { cameraService, CameraServiceError } from './service'
import { normalizeMediamtxPath } from './provision'
import type { CameraSourceType } from './types'

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().or(z.literal(''))

export const cameraImportRowSchema = z
  .object({
    name: z.string().trim().min(1, 'نام دوربین الزامی است').max(100),
    // CSV uses lowercase `type`; JSON clients may send `sourceType` directly.
    type: z.enum(['push', 'rtsp']).optional(),
    sourceType: z.enum(['PUSH', 'RTSP']).optional(),
    path: optionalText(200),
    sourceUrl: optionalText(2_000),
    sourceOnDemand: z.boolean().optional(),
    status: z.enum(['ONLINE', 'OFFLINE', 'UNKNOWN']).optional(),
    fieldId: optionalText(100),
    marketId: optionalText(100),
    boothId: optionalText(100),
    // Human-friendly names resolved on import.
    field: optionalText(100),
    market: optionalText(100),
    booth: optionalText(50),
  })
  .superRefine((row, ctx) => {
    const sourceType = row.sourceType ?? (row.type === 'rtsp' ? 'RTSP' : 'PUSH')
    if (sourceType === 'RTSP' && !row.sourceUrl) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'برای دوربین RTSP، آدرس دوربین الزامی است',
      })
    }
    if (row.sourceUrl && !/^rtsps?:\/\//i.test(row.sourceUrl)) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'آدرس دوربین باید RTSP باشد',
      })
    }
  })

export const importCamerasRequestSchema = z
  .object({
    cameras: z.array(z.unknown()).optional(),
    content: z.string().max(2_000_000).optional(),
    format: z.enum(['json', 'csv']).optional(),
  })
  .refine(data => Boolean(data.cameras?.length || data.content?.trim()), {
    message: 'فایل یا فهرست دوربین‌ها الزامی است',
  })

export type CameraImportRow = z.infer<typeof cameraImportRowSchema>

export interface CameraImportResult {
  row: number
  name: string
  status: 'created' | 'updated' | 'failed'
  cameraId?: string
  reason?: string
}

function rowError(error: unknown): string {
  if (error instanceof ScopeError) return 'مکان دوربین خارج از دسترسی شماست'
  if (error instanceof CameraServiceError) return error.message
  if (error instanceof Error) return error.message
  return 'خطای نامشخص'
}

async function resolveField(row: CameraImportRow): Promise<string | null> {
  if (row.fieldId) {
    const field = await db.field.findFirst({
      where: { id: row.fieldId, deletedAt: null },
      select: { id: true },
    })
    if (!field) throw new Error('میدان انتخاب‌شده پیدا نشد')
    return field.id
  }
  if (!row.field) return null
  const fields = await db.field.findMany({
    where: { name: { equals: row.field, mode: 'insensitive' }, deletedAt: null },
    select: { id: true },
  })
  if (fields.length === 0) throw new Error(`میدان «${row.field}» پیدا نشد`)
  if (fields.length > 1) throw new Error(`نام میدان «${row.field}» تکراری است؛ شناسه میدان را وارد کنید`)
  return fields[0].id
}

async function resolveMarket(row: CameraImportRow, fieldId: string | null): Promise<string | null> {
  if (row.marketId) {
    const market = await db.market.findFirst({
      where: { id: row.marketId, deletedAt: null },
      select: { id: true, fieldId: true },
    })
    if (!market) throw new Error('بازار انتخاب‌شده پیدا نشد')
    if (fieldId && market.fieldId !== fieldId) {
      throw new Error('بازار انتخاب‌شده به میدان انتخاب‌شده تعلق ندارد')
    }
    return market.id
  }
  if (!row.market) return null
  const markets = await db.market.findMany({
    where: {
      name: { equals: row.market, mode: 'insensitive' },
      deletedAt: null,
      ...(fieldId ? { fieldId } : {}),
    },
    select: { id: true },
  })
  if (markets.length === 0) throw new Error(`بازار «${row.market}» پیدا نشد`)
  if (markets.length > 1) {
    throw new Error(`نام بازار «${row.market}» تکراری است؛ میدان یا شناسه بازار را وارد کنید`)
  }
  return markets[0].id
}

async function resolveRowLocation(row: CameraImportRow) {
  if (row.boothId) {
    const booth = await db.booth.findFirst({
      where: { id: row.boothId, deletedAt: null },
      select: { id: true },
    })
    if (!booth) throw new Error('غرفه انتخاب‌شده پیدا نشد')
    return resolveLocation({ boothId: booth.id })
  }

  const fieldId = await resolveField(row)
  const marketId = await resolveMarket(row, fieldId)

  if (row.booth) {
    if (!marketId) throw new Error('برای ثبت غرفه، بازار را هم مشخص کنید')
    const booth = await db.booth.findFirst({
      where: { number: row.booth, marketId, deletedAt: null },
      select: { id: true },
    })
    if (!booth) throw new Error(`غرفه «${row.booth}» در این بازار پیدا نشد`)
    return resolveLocation({ boothId: booth.id })
  }

  if (marketId) return resolveLocation({ marketId })
  return resolveLocation({ fieldId })
}

/**
 * Bulk upsert cameras from a validated file.
 *
 * Each row is independent: a bad RTSP URL or an unknown market fails only that
 * row, and the summary reports why. MediaMTX paths are provisioned by the
 * camera service exactly like a single camera.
 */
export async function importCameras(
  rows: CameraImportRow[],
  actor: { id: string; role: Role },
): Promise<{ results: CameraImportResult[]; summary: { created: number; updated: number; failed: number } }> {
  const results: CameraImportResult[] = []

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 1
    try {
      const location = await resolveRowLocation(row)
      await assertLocationScope(actor.id, actor.role, location)

      const sourceType: CameraSourceType =
        row.sourceType ?? (row.type === 'rtsp' ? 'RTSP' : 'PUSH')
      const sourceUrl = sourceType === 'RTSP' ? row.sourceUrl ?? null : null
      if (sourceType === 'RTSP' && !sourceUrl) {
        throw new Error('برای دوربین RTSP، آدرس دوربین الزامی است')
      }

      let existing: { id: string } | null = row.path
        ? await cameraRepository.findByMediamtxPath(safePath(row.path))
        : null
      if (!existing) {
        existing = await cameraRepository.findActiveByNameAndLocation(row.name, location)
      }

      if (existing) {
        const camera = await cameraService.update(existing.id, {
          name: row.name,
          sourceType,
          sourceUrl,
          path: row.path ? safePath(row.path) : undefined,
          sourceOnDemand: row.sourceOnDemand,
          status: row.status,
          fieldId: location.fieldId,
          marketId: location.marketId,
          boothId: location.boothId,
        })
        results.push({ row: rowNumber, name: row.name, status: 'updated', cameraId: camera.id })
      } else {
        const camera = await cameraService.create({
          name: row.name,
          streamUrl: '',
          status: row.status ?? 'UNKNOWN',
          sourceType,
          sourceUrl: sourceUrl ?? '',
          path: row.path ? safePath(row.path) : '',
          sourceOnDemand: row.sourceOnDemand ?? true,
          fieldId: location.fieldId ?? undefined,
          marketId: location.marketId ?? undefined,
          boothId: location.boothId ?? undefined,
        })
        results.push({ row: rowNumber, name: row.name, status: 'created', cameraId: camera.id })
      }
    } catch (error) {
      results.push({
        row: rowNumber,
        name: row.name,
        status: 'failed',
        reason: rowError(error),
      })
    }
  }

  return {
    results,
    summary: {
      created: results.filter(item => item.status === 'created').length,
      updated: results.filter(item => item.status === 'updated').length,
      failed: results.filter(item => item.status === 'failed').length,
    },
  }
}

function safePath(path: string): string {
  try {
    return normalizeMediamtxPath(path)
  } catch {
    // The camera service reports the path error with a Persian message.
    return path
  }
}
