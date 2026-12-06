'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import { AlertTriangle, Apple, CalendarRange, Clock, Download, Gauge, Ruler, Settings2, TrendingUp } from 'lucide-react'
import { GlobalFilterBar } from '@/components/management/global-filter-bar'
import { EmptyAnalytics, Panel } from '@/components/management/analytics-ui'
import { useTokenizedUrl } from '@/hooks/use-tokenized-url'
import { FRUIT_API_BASE } from '@/lib/fruit-api'
import { useManagementFilters } from '@/stores/management-filters'

interface SizeSummary {
  count: number
  mean: number
  median: number
  min: number
  max: number
  p10: number
  p90: number
}

interface CameraReport {
  cameraId: string
  cameraName: string
  location: {
    fieldName: string | null
    marketName: string | null
    boothName: string | null
  }
  countIntervalMinutes: number
  qualityIntervalMinutes: number
  qualityEnabled: boolean
  primaryForZone: boolean
  latest: {
    at: string
    fruitCount: number | null
    freshnessScore: number | null
    grade: string | null
    measurementMode: string | null
    previewUrl: string | null
  } | null
  counts: { samples: number; latest: number | null; mean: number | null; median: number | null; min: number | null; max: number | null }
  size: { diameter_mm: SizeSummary | null } | null
  quality: {
    samples: number
    evaluatedFruits: number
    freshnessScore: number | null
    freshPercent: number | null
    middlePercent: number | null
    rottenPercent: number | null
    grades: Record<string, number>
  }
  coverage: {
    expectedCountRuns: number
    successfulCountRuns: number
    countPercent: number | null
    expectedQualityRuns: number
    successfulQualityRuns: number
    qualityPercent: number | null
    failures: number
  }
  flags: string[]
  nextDueAt: string | null
}

interface Report {
  range: { from: string; to: string }
  summary: {
    cameras: number
    reportingCameras: number
    camerasWithData: number
    latestFruitTotal: number | null
    medianCameraCount: number | null
    sizes: { diameter_mm: SizeSummary | null } | null
    quality: {
      samples: number
      evaluatedFruits: number
      freshnessScore: number | null
      freshPercent: number | null
      middlePercent: number | null
      rottenPercent: number | null
    }
    coverage: {
      expectedCountRuns: number
      successfulCountRuns: number
      countPercent: number | null
      failures: number
    }
    exceptionCameras: number
  }
  cameras: CameraReport[]
}

async function appJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: 'no-store' })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = body?.detail?.detail ?? body?.detail ?? body?.error
    throw new Error(typeof detail === 'string' ? detail : 'خطا در دریافت گزارش')
  }
  return body as T
}

function number(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toLocaleString('fa-IR', { maximumFractionDigits: digits })
}

function dateTime(value: string | null | undefined): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('fa-IR', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

function place(camera: CameraReport): string {
  return [camera.location.boothName ? `غرفه ${camera.location.boothName}` : null, camera.location.marketName, camera.location.fieldName]
    .filter(Boolean)
    .join(' · ') || 'بدون مکان'
}

function Metric({ title, value, suffix, icon: Icon }: { title: string; value: string; suffix?: string; icon: typeof Apple }) {
  return (
    <article className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">{title}</p>
          <p className="mt-2 text-2xl font-bold tracking-tight">{value}{suffix && <span className="ms-1 text-xs font-normal text-muted-foreground">{suffix}</span>}</p>
        </div>
        <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
      </div>
    </article>
  )
}

/** Live countdown to the next scheduled job for one camera. Ticks every second. */
function NextJobClock({ nextDueAt, intervalMinutes }: { nextDueAt: string | null; intervalMinutes: number }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(id)
  }, [])

  if (!nextDueAt) return <span className="text-muted-foreground">—</span>

  const dueMs = new Date(nextDueAt).getTime()
  const diffMs = dueMs - now

  if (diffMs <= 0) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
        <Clock className="size-3 shrink-0" />
        در حال اجرا
      </span>
    )
  }

  const totalSeconds = Math.ceil(diffMs / 1_000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60

  // Color shifts from muted → amber → green as the job approaches
  const fractionRemaining = Math.min(1, diffMs / (intervalMinutes * 60_000))
  const colorClass =
    fractionRemaining > 0.5
      ? 'text-muted-foreground'
      : fractionRemaining > 0.15
        ? 'text-amber-700'
        : 'font-medium text-emerald-700'

  return (
    <span className={`inline-flex items-center gap-1 tabular-nums ${colorClass}`}>
      <Clock className="size-3 shrink-0" />
      {minutes > 0
        ? `${minutes.toLocaleString('fa-IR')} دقیقه ${seconds.toLocaleString('fa-IR')} ثانیه`
        : `${seconds.toLocaleString('fa-IR')} ثانیه`}
    </span>
  )
}

/** One annotated frame from the latest sampling run, with every detected fruit. */
function RunPreview({ url }: { url: string | null }) {
  const fullUrl = url ? (url.startsWith('http') ? url : `${FRUIT_API_BASE}${url}`) : null
  const src = useTokenizedUrl(fullUrl)
  if (!url || !src) return null
  return (
    <a href={src} target="_blank" rel="noreferrer" className="mt-2 block w-fit">
      <img
        src={src}
        alt="پیش‌نمایش میوه‌های شناسایی‌شده"
        className="h-16 w-24 rounded border object-cover"
        loading="lazy"
      />
    </a>
  )
}

export function FruitMonitoringClient() {
  const { data: session } = useSession()
  const filters = useManagementFilters()
  const canConfigure = session?.user.role === 'ORG_ADMIN' || session?.user.role === 'FIELD_MANAGER'
  const query = useMemo(() => {
    const params = new URLSearchParams({ locationType: filters.locationType, from: filters.from, to: filters.to })
    if (filters.locationId) params.set('locationId', filters.locationId)
    return params.toString()
  }, [filters.locationType, filters.locationId, filters.from, filters.to])
  const exportBase = `/api/fruit-sampling/export?${query}`

  const report = useQuery<{ data: Report }>({
    queryKey: ['fruit-sampling-report', query],
    queryFn: () => appJson(`/api/fruit-sampling/report?${query}`),
    refetchInterval: 5 * 60_000,
  })
  const data = report.data?.data
  const size = data?.summary.sizes?.diameter_mm

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">پایش دوره‌ای میوه</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">نمونه‌برداری خودکار از پالت همه دوربین‌های فعال و گزارش تجمیعی شمارش، اندازه و کیفیت</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data && <>
            <a href={`${exportBase}&format=csv`} className="inline-flex items-center gap-1 rounded-lg border bg-card px-3 py-2 text-xs hover:bg-accent"><Download className="size-4" />CSV</a>
            <a href={`${exportBase}&format=json`} className="inline-flex items-center gap-1 rounded-lg border bg-card px-3 py-2 text-xs hover:bg-accent"><Download className="size-4" />JSON</a>
          </>}
          {canConfigure && <Link href="/fruit-monitoring/settings" className="inline-flex items-center gap-1 rounded-lg border bg-card px-3 py-2 text-xs hover:bg-accent"><Settings2 className="size-4" />تنظیمات نمونه‌برداری</Link>}
        </div>
      </div>
      <GlobalFilterBar />

      {report.isLoading ? <div className="h-32 animate-pulse rounded-xl bg-muted" /> : report.isError ? (
        <EmptyAnalytics label={report.error instanceof Error ? report.error.message : 'دریافت گزارش ناموفق بود.'} />
      ) : !data ? null : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric title="میوه در آخرین نمونه‌ها" value={number(data.summary.latestFruitTotal)} suffix="عدد" icon={Apple} />
            <Metric title="میانه شمارش هر دوربین" value={number(data.summary.medianCameraCount)} suffix="عدد" icon={TrendingUp} />
            <Metric title="میانه قطر میوه" value={number(size?.median, 1)} suffix="میلی‌متر" icon={Ruler} />
            <Metric title="پوشش اجرای شمارش" value={number(data.summary.coverage.countPercent, 1)} suffix="٪" icon={Gauge} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <article className="rounded-xl border bg-card p-4 text-sm shadow-sm">
              <p className="text-xs text-muted-foreground">دوربین‌های گزارش‌ده</p>
              <p className="mt-2 font-semibold">{number(data.summary.camerasWithData)} از {number(data.summary.reportingCameras)}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">{number(data.summary.cameras)} دوربین تنظیم‌شده</p>
            </article>
            <article className="rounded-xl border bg-card p-4 text-sm shadow-sm">
              <p className="text-xs text-muted-foreground">تازگی وزنی</p>
              <p className="mt-2 font-semibold">{number(data.summary.quality.freshnessScore, 1)} / ۱۰۰</p>
              <p className="mt-1 text-[11px] text-muted-foreground">{number(data.summary.quality.evaluatedFruits)} میوه ارزیابی‌شده در {number(data.summary.quality.samples)} نوبت</p>
            </article>
            <article className="rounded-xl border bg-card p-4 text-sm shadow-sm">
              <p className="text-xs text-muted-foreground">ترکیب کیفیت</p>
              <p className="mt-2 font-semibold">تازه {number(data.summary.quality.freshPercent, 1)}٪ · متوسط {number(data.summary.quality.middlePercent, 1)}٪</p>
              <p className="mt-1 text-[11px] text-muted-foreground">خراب {number(data.summary.quality.rottenPercent, 1)}٪</p>
            </article>
            <article className={`rounded-xl border p-4 text-sm shadow-sm ${data.summary.exceptionCameras > 0 ? 'border-amber-300 bg-amber-50' : 'bg-card'}`}>
              <p className="text-xs text-muted-foreground">دوربین‌های نیازمند بررسی</p>
              <p className="mt-2 flex items-center gap-1 font-semibold"><AlertTriangle className="size-4 text-amber-600" />{number(data.summary.exceptionCameras)}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">{number(data.summary.coverage.failures)} اجرای ناموفق در بازه</p>
            </article>
          </div>

          <Panel title="گزارش هر دوربین" description={`بازه ${data.range.from} تا ${data.range.to} · شمارش‌ها نمونه هستند و جمع زده نمی‌شوند`} action={<CalendarRange className="size-4 text-muted-foreground" />}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[72rem] text-right text-xs">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    <th className="p-2 font-medium">دوربین / مکان</th>
                    <th className="p-2 font-medium">آخرین نمونه</th>
                    <th className="p-2 font-medium">نمونه بعدی</th>
                    <th className="p-2 font-medium">شمارش بازه (میانه / کمینه–بیشینه)</th>
                    <th className="p-2 font-medium">قطر میوه (میانه / میانگین)</th>
                    <th className="p-2 font-medium">کیفیت وزنی</th>
                    <th className="p-2 font-medium">پوشش</th>
                    <th className="p-2 font-medium">هشدار</th>
                  </tr>
                </thead>
                <tbody>
                  {data.cameras.map(camera => (
                    <tr key={camera.cameraId} className="border-b last:border-0 align-top">
                      <td className="p-2">
                        <p className="font-medium">{camera.cameraName}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{place(camera)}</p>
                        {!camera.primaryForZone && <p className="mt-1 text-[10px] text-amber-700">در جمع کل محاسبه نمی‌شود</p>}
                      </td>
                      <td className="p-2">
                        {camera.latest ? <>
                          <p className="font-medium">{number(camera.latest.fruitCount)} میوه</p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{dateTime(camera.latest.at)}</p>
                          <p className="text-[11px] text-muted-foreground">{camera.latest.measurementMode === 'estimated' ? 'اندازه تخمینی' : camera.latest.measurementMode === 'calibrated' ? 'اندازه کالیبره' : '—'}</p>
                          <RunPreview url={camera.latest.previewUrl} />
                        </> : <span className="text-muted-foreground">بدون داده</span>}
                      </td>
                      <td className="p-2">
                        <NextJobClock nextDueAt={camera.nextDueAt} intervalMinutes={camera.countIntervalMinutes} />
                        <p className="mt-1 text-[11px] text-muted-foreground">هر {number(camera.countIntervalMinutes)} دقیقه</p>
                      </td>
                      <td className="p-2">
                        <p className="font-medium">{number(camera.counts.median)}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{number(camera.counts.min)} تا {number(camera.counts.max)} · {number(camera.counts.samples)} نمونه</p>
                      </td>
                      <td className="p-2">
                        <p className="font-medium">{number(camera.size?.diameter_mm?.median, 1)} / {number(camera.size?.diameter_mm?.mean, 1)} میلی‌متر</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">P10 {number(camera.size?.diameter_mm?.p10, 1)} · P90 {number(camera.size?.diameter_mm?.p90, 1)}</p>
                      </td>
                      <td className="p-2">
                        <p className="font-medium">{number(camera.quality.freshnessScore, 1)} / ۱۰۰</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">تازه {number(camera.quality.freshPercent, 1)}٪ · خراب {number(camera.quality.rottenPercent, 1)}٪</p>
                        <p className="text-[11px] text-muted-foreground">{number(camera.quality.samples)} ارزیابی</p>
                      </td>
                      <td className="p-2">
                        <p className="font-medium">شمارش {number(camera.coverage.countPercent, 1)}٪</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">کیفیت {camera.qualityEnabled ? `${number(camera.coverage.qualityPercent, 1)}٪` : 'غیرفعال'}</p>
                      </td>
                      <td className="p-2">
                        {camera.flags.length > 0 ? <div className="flex flex-wrap gap-1">{camera.flags.map(flag => <span key={flag} className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-900">{flag}</span>)}</div> : <span className="text-emerald-700">سالم</span>}
                      </td>
                    </tr>
                  ))}
                  {data.cameras.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">دوربینی برای این فیلتر تنظیم نشده است.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-3 rounded-lg border bg-muted/30 p-3 text-[11px] leading-6 text-muted-foreground">
              «شمارش بازه» میانه و دامنه نمونه‌های همان پالت در طول زمان است، نه تعداد میوه‌های یکتای فروخته‌شده. برای جلوگیری از شمارش تکراری، از هر دوربین فقط آخرین نمونه در جمع کل استفاده می‌شود. اندازه‌ها از همه میوه‌های مشاهده‌شده در نمونه‌های موفق و کیفیت بر اساس تعداد میوه ارزیابی‌شده وزن‌دهی شده است.
            </p>
          </Panel>
        </>
      )}
    </div>
  )
}
