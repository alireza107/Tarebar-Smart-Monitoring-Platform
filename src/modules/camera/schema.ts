import { z } from 'zod'

/** MediaMTX path input: ASCII, no empty, dot or double-slash segments. */
export const mediamtxPathSchema = z
  .string()
  .trim()
  .min(1, 'مسیر استریم الزامی است')
  .max(200, 'مسیر استریم بیش از حد طولانی است')

const rtspUrlSchema = z
  .string()
  .trim()
  .url('آدرس دوربین نامعتبر است')
  .refine(value => /^rtsps?:\/\//i.test(value), 'آدرس دوربین باید RTSP باشد')

export const cameraSourceTypeSchema = z.enum(['PUSH', 'RTSP'])

export const createCameraSchema = z
  .object({
    name: z.string().min(1, 'نام دوربین الزامی است').max(100),
    // Legacy direct URL. New cameras use `path` + `sourceType`.
    streamUrl: z.string().url('آدرس استریم نامعتبر است').optional().or(z.literal('')),
    status: z.enum(['ONLINE', 'OFFLINE', 'UNKNOWN']).default('UNKNOWN'),
    sourceType: cameraSourceTypeSchema.optional(),
    sourceUrl: rtspUrlSchema.optional().or(z.literal('')),
    path: mediamtxPathSchema.optional().or(z.literal('')),
    sourceOnDemand: z.boolean().default(true),
    fieldId: z.string().optional(),
    marketId: z.string().optional(),
    boothId: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.sourceType === 'RTSP' && !data.sourceUrl) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'برای دوربین RTSP، آدرس دوربین الزامی است',
      })
    }
  })

export const updateCameraSchema = z.object({
  name: z.string().min(1, 'نام دوربین الزامی است').max(100).optional(),
  // Legacy direct URL, accepted for existing records that predate provisioning.
  streamUrl: z.string().url('آدرس استریم نامعتبر است').optional().or(z.literal('')),
  status: z.enum(['ONLINE', 'OFFLINE', 'UNKNOWN']).optional(),
  sourceType: cameraSourceTypeSchema.optional(),
  sourceUrl: rtspUrlSchema.optional().nullable().or(z.literal('')),
  path: mediamtxPathSchema.optional().nullable().or(z.literal('')),
  sourceOnDemand: z.boolean().optional(),
  fieldId: z.string().optional().nullable(),
  marketId: z.string().optional().nullable(),
  boothId: z.string().optional().nullable(),
})

// JPEG/PNG/WebP data URL, base64-length capped (~3MB decoded) to bound row size.
export const cameraSnapshotSchema = z.object({
  dataUrl: z
    .string()
    .regex(/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+=*$/, 'تصویر نامعتبر است')
    .max(4_000_000, 'حجم تصویر بیش از حد مجاز است'),
})

export type CreateCameraDto = z.infer<typeof createCameraSchema>
export type UpdateCameraDto = z.infer<typeof updateCameraSchema>
