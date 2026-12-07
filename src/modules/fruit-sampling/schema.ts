import { z } from 'zod'

export const COUNT_INTERVAL_OPTIONS = [5, 10, 15, 20, 30, 60] as const
export type CountIntervalMinutes = (typeof COUNT_INTERVAL_OPTIONS)[number]

const normalizedPoint = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
})

export const fruitProfileWriteSchema = z
  .object({
    enabled: z.boolean(),
    palletType: z.string().min(1).max(60),
    corners: z.array(normalizedPoint).length(4),
    countIntervalMinutes: z.number().int().min(1).max(60),
    qualityIntervalMinutes: z.number().int().min(1).max(1440),
    qualityEnabled: z.boolean(),
    primaryForZone: z.boolean().default(true),
    zoneLabel: z.string().max(120).optional().nullable(),
  })
  .superRefine((value, context) => {
    if (value.qualityEnabled && value.qualityIntervalMinutes % value.countIntervalMinutes !== 0) {
      context.addIssue({
        code: 'custom',
        path: ['qualityIntervalMinutes'],
        message: 'بازه کیفیت باید مضربی از بازه شمارش باشد',
      })
    }
    if (value.qualityEnabled && value.qualityIntervalMinutes < value.countIntervalMinutes) {
      context.addIssue({
        code: 'custom',
        path: ['qualityIntervalMinutes'],
        message: 'بازه کیفیت نمی‌تواند کوتاه‌تر از بازه شمارش باشد',
      })
    }
  })

export type FruitProfileWriteDto = z.infer<typeof fruitProfileWriteSchema>

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const fruitSamplingReportQuerySchema = z
  .object({
    locationType: z.enum(['organization', 'field', 'market', 'booth']).default('organization'),
    locationId: z.string().min(1).optional(),
    cameraId: z.string().min(1).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .superRefine((value, context) => {
    if (value.locationType !== 'organization' && !value.locationId) {
      context.addIssue({ code: 'custom', path: ['locationId'], message: 'locationId is required' })
    }
    if (value.from && value.to && value.from > value.to) {
      context.addIssue({ code: 'custom', path: ['to'], message: 'to must be on or after from' })
    }
  })

export type FruitSamplingReportQuery = z.infer<typeof fruitSamplingReportQuerySchema>
