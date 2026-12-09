'use client'

import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const pathPattern = /^[A-Za-z0-9._~/-]+$/

const cameraFormSchema = z
  .object({
    name: z.string().min(1, 'نام دوربین الزامی است').max(100),
    sourceType: z.enum(['PUSH', 'RTSP']),
    path: z
      .string()
      .max(200)
      .refine(value => !value || pathPattern.test(value), {
        message: 'فقط حروف لاتین، رقم، خط تیره، نقطه و اسلش مجاز است',
      }),
    sourceUrl: z.string().max(2_000),
    sourceOnDemand: z.boolean(),
    status: z.enum(['ONLINE', 'OFFLINE', 'UNKNOWN']),
    fieldId: z.string().optional().or(z.literal('')),
    marketId: z.string().optional().or(z.literal('')),
    boothId: z.string().optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    if (data.sourceType === 'RTSP' && !data.sourceUrl.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'برای دوربین RTSP، آدرس دوربین الزامی است',
      })
    }
    if (data.sourceUrl.trim() && !/^rtsps?:\/\//i.test(data.sourceUrl.trim())) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'آدرس دوربین باید با rtsp:// یا rtsps:// شروع شود',
      })
    }
  })

export type CameraFormValues = z.infer<typeof cameraFormSchema>

const statusLabels: Record<string, string> = {
  ONLINE:  'آنلاین',
  OFFLINE: 'آفلاین',
  UNKNOWN: 'نامشخص',
}

interface CameraFormProps {
  defaultValues?: Partial<CameraFormValues>
  onSubmit: (data: CameraFormValues) => void
  onCancel: () => void
  isPending: boolean
  submitLabel?: string
}

export function CameraForm({ defaultValues, onSubmit, onCancel, isPending, submitLabel = 'ذخیره' }: CameraFormProps) {
  const { register, handleSubmit, watch, formState: { errors } } = useForm<CameraFormValues>({
    resolver: zodResolver(cameraFormSchema),
    defaultValues: {
      sourceType: 'PUSH',
      path: '',
      sourceUrl: '',
      sourceOnDemand: true,
      status: 'UNKNOWN',
      ...defaultValues,
    },
  })

  const sourceType = watch('sourceType')

  const { data: fields = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['fields-select'],
    queryFn: () => fetch('/api/fields').then(r => r.json()).then(j => j.data),
  })

  const { data: markets = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['markets-select'],
    queryFn: () => fetch('/api/markets').then(r => r.json()).then(j => j.data),
  })

  const { data: booths = [] } = useQuery<{ id: string; number: string; market: { name: string } }[]>({
    queryKey: ['booths-select'],
    queryFn: () => fetch('/api/booths').then(r => r.json()).then(j => j.data),
  })

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="space-y-1">
        <Label htmlFor="name">نام دوربین</Label>
        <Input id="name" {...register('name')} placeholder="مثال: دوربین ورودی" />
        {errors.name && <p className="text-sm text-red-500">{errors.name.message}</p>}
      </div>

      <div className="space-y-1">
        <Label htmlFor="sourceType">نوع اتصال</Label>
        <select
          id="sourceType"
          {...register('sourceType')}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="PUSH">موبایل / Larix — گوشی به سرور انتشار می‌دهد</option>
          <option value="RTSP">دوربین IP / RTSP — سرور از دوربین می‌خواند</option>
        </select>
      </div>

      {sourceType === 'RTSP' && (
        <div className="space-y-1">
          <Label htmlFor="sourceUrl">آدرس RTSP دوربین</Label>
          <Input
            id="sourceUrl"
            {...register('sourceUrl')}
            placeholder="rtsp://admin:password@192.168.5.34:554/Streaming/Channels/101"
            dir="ltr"
          />
          {errors.sourceUrl && <p className="text-sm text-red-500">{errors.sourceUrl.message}</p>}
          <p className="text-xs text-muted-foreground">
            نام کاربری و رمز عبور داخل آدرس قرار می‌گیرد و فقط برای مدیران قابل ویرایش نمایش داده می‌شود.
          </p>
        </div>
      )}

      <div className="space-y-1">
        <Label htmlFor="path">مسیر استریم در MediaMTX (اختیاری)</Label>
        <Input
          id="path"
          {...register('path')}
          placeholder={sourceType === 'PUSH' ? 'live/entrance-1' : 'live/camera-1'}
          dir="ltr"
        />
        {errors.path && <p className="text-sm text-red-500">{errors.path.message}</p>}
        <p className="text-xs text-muted-foreground">
          اگر خالی بماند از نام دوربین ساخته می‌شود. همین مسیر در Larix و آدرس پردازش استفاده می‌شود.
        </p>
      </div>

      {sourceType === 'RTSP' && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" {...register('sourceOnDemand')} className="size-4" />
          اتصال به دوربین فقط هنگام درخواست (On-demand)
        </label>
      )}

      <div className="space-y-1">
        <Label htmlFor="status">وضعیت</Label>
        <select
          id="status"
          {...register('status')}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
        >
          {Object.entries(statusLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <Label htmlFor="fieldId">میدان (اختیاری)</Label>
        <select
          id="fieldId"
          {...register('fieldId')}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="">-- بدون میدان --</option>
          {fields.map(f => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <Label htmlFor="marketId">بازار (اختیاری)</Label>
        <select
          id="marketId"
          {...register('marketId')}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="">-- بدون بازار --</option>
          {markets.map(m => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <Label htmlFor="boothId">غرفه (اختیاری)</Label>
        <select
          id="boothId"
          {...register('boothId')}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="">-- بدون غرفه --</option>
          {booths.map(b => (
            <option key={b.id} value={b.id}>
              غرفه {b.number} — {b.market.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isPending}>
          انصراف
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending ? 'در حال ذخیره...' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
