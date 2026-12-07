'use client'

import { FormEvent, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, Play, RotateCcw, Save, ScanLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Camera } from '@/modules/camera/types'

interface Point { x: number; y: number }

interface Profile {
  id: string
  cameraId: string
  cameraName: string
  enabled: boolean
  palletType: string
  corners: Point[]
  countIntervalMinutes: number
  qualityIntervalMinutes: number
  qualityEnabled: boolean
  primaryForZone: boolean
  zoneLabel: string | null
  calibrated: boolean
  calibrationError: number | null
  lastScheduledAt: string | null
  lastSuccessAt: string | null
  lastFailureAt: string | null
  consecutiveFailures: number
  lastError: string | null
  nextDueAt: string | null
  location: { fieldName: string | null; marketName: string | null; boothName: string | null }
}

interface Calibration { cameraId: string; reprojectionError: number }

const COUNT_INTERVALS = [5, 10, 15, 20, 30, 60]
const DEFAULT_CORNERS: Point[] = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }]

async function appJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = body?.detail?.detail ?? body?.detail ?? body?.error
    throw new Error(typeof detail === 'string' ? detail : 'خطا در ارتباط با سامانه')
  }
  return body as T
}

function orderCorners(points: Point[]): Point[] {
  if (points.length !== 4) return points
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length
  const sorted = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx))
  const start = sorted.reduce((best, point, index) => {
    const score = point.x + point.y
    return score < sorted[best].x + sorted[best].y ? index : best
  }, 0)
  return [...sorted.slice(start), ...sorted.slice(0, start)]
}

function intervalOptions(count: number): number[] {
  const options: number[] = []
  for (let multiplier = 1; multiplier <= 24; multiplier += 1) {
    const value = count * multiplier
    if (value > 1440) break
    options.push(value)
  }
  return options
}

function place(profile: Profile): string {
  return [profile.location.boothName ? `غرفه ${profile.location.boothName}` : null, profile.location.marketName, profile.location.fieldName].filter(Boolean).join(' · ') || 'بدون مکان'
}

export function FruitSamplingSettingsClient() {
  const queryClient = useQueryClient()
  const [cameraId, setCameraId] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [palletType, setPalletType] = useState('standard_large')
  const [countInterval, setCountInterval] = useState(30)
  const [qualityInterval, setQualityInterval] = useState(60)
  const [qualityEnabled, setQualityEnabled] = useState(true)
  const [primaryForZone, setPrimaryForZone] = useState(true)
  const [zoneLabel, setZoneLabel] = useState('')
  const [corners, setCorners] = useState<Point[]>(DEFAULT_CORNERS)
  const [message, setMessage] = useState<string | null>(null)

  const cameras = useQuery<{ data: Camera[] }>({ queryKey: ['cameras'], queryFn: () => appJson('/api/cameras') })
  const calibrations = useQuery<{ data: Calibration[] }>({ queryKey: ['camera-calibrations'], queryFn: () => appJson('/api/camera-calibrations') })
  const profiles = useQuery<{ data: Profile[] }>({ queryKey: ['fruit-sampling-profiles'], queryFn: () => appJson('/api/fruit-sampling/profiles') })
  const snapshot = useQuery<{ data: { dataUrl: string | null } }>({
    queryKey: ['camera-snapshot', cameraId],
    queryFn: () => appJson(`/api/cameras/${cameraId}/snapshot`),
    enabled: Boolean(cameraId),
  })

  const calibratedIds = useMemo(() => new Set((calibrations.data?.data ?? []).map(item => item.cameraId)), [calibrations.data])
  const profile = profiles.data?.data.find(item => item.cameraId === cameraId) ?? null
  const selectedCamera = cameras.data?.data.find(camera => camera.id === cameraId) ?? null
  const options = intervalOptions(countInterval)
  const effectiveQuality = options.includes(qualityInterval) ? qualityInterval : countInterval

  useEffect(() => {
    if (!cameraId && cameras.data?.data.length) setCameraId(cameras.data.data[0].id)
  }, [cameraId, cameras.data])

  useEffect(() => {
    if (!profile) {
      setEnabled(false)
      setPalletType('standard_large')
      setCountInterval(30)
      setQualityInterval(60)
      setQualityEnabled(true)
      setPrimaryForZone(true)
      setZoneLabel('')
      setCorners(DEFAULT_CORNERS)
      return
    }
    setEnabled(profile.enabled)
    setPalletType(profile.palletType)
    setCountInterval(profile.countIntervalMinutes)
    setQualityInterval(profile.qualityIntervalMinutes)
    setQualityEnabled(profile.qualityEnabled)
    setPrimaryForZone(profile.primaryForZone)
    setZoneLabel(profile.zoneLabel ?? '')
    setCorners(profile.corners?.length === 4 ? profile.corners : DEFAULT_CORNERS)
  }, [profile])

  const countsPerDay = Math.floor(1440 / countInterval)
  const qualityPerDay = qualityEnabled ? Math.floor(1440 / effectiveQuality) : 0

  const save = useMutation({
    mutationFn: () => appJson<{ data: Profile }>(`/api/cameras/${cameraId}/fruit-profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled,
        palletType,
        corners,
        countIntervalMinutes: countInterval,
        qualityIntervalMinutes: effectiveQuality,
        qualityEnabled,
        primaryForZone,
        zoneLabel: zoneLabel || null,
      }),
    }),
    onSuccess: () => {
      setMessage('تنظیمات ذخیره شد.')
      queryClient.invalidateQueries({ queryKey: ['fruit-sampling-profiles'] })
      queryClient.invalidateQueries({ queryKey: ['fruit-sampling-report'] })
    },
    onError: error => setMessage(error.message),
  })

  const runNow = useMutation({
    mutationFn: () => appJson<{ data: { ok: boolean; error?: string } }>('/api/fruit-sampling/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cameraId }),
    }),
    onSuccess: data => {
      setMessage(data.data.ok ? 'نمونه‌برداری اجرا شد.' : `نمونه‌برداری ناموفق بود: ${data.data.error ?? ''}`)
      queryClient.invalidateQueries({ queryKey: ['fruit-sampling-profiles'] })
      queryClient.invalidateQueries({ queryKey: ['fruit-sampling-report'] })
    },
    onError: error => setMessage(error.message),
  })

  function clickPreview(event: React.MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const point = {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    }
    setCorners(current => orderCorners(current.length >= 4 ? [point] : [...current, point]))
  }

  function updatePoint(index: number, axis: 'x' | 'y', value: string) {
    const numeric = Number(value) / 100
    if (!Number.isFinite(numeric)) return
    setCorners(current => current.map((point, pointIndex) => pointIndex === index ? { ...point, [axis]: numeric } : point))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    setMessage(null)
    save.mutate()
  }

  const snapshotUrl = snapshot.data?.data.dataUrl ?? null
  const calibrated = calibratedIds.has(cameraId)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">تنظیمات پایش دوره‌ای میوه</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">برای هر دوربین یک محدوده پالت ثابت، بازه شمارش و بازه کیفیت تعیین کنید</p>
        </div>
        <Link href="/fruit-monitoring" className="inline-flex items-center gap-1 rounded-lg border bg-card px-3 py-2 text-xs hover:bg-accent">گزارش پایش <ArrowRight className="size-4 rotate-180" /></Link>
      </div>

      <div className="grid gap-5 xl:grid-cols-[22rem_1fr]">
        <section className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
          <Label htmlFor="sampling-camera">دوربین</Label>
          <select id="sampling-camera" value={cameraId} onChange={event => { setCameraId(event.target.value); setMessage(null) }} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
            {(cameras.data?.data ?? []).map(camera => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
          </select>
          {cameras.data?.data.length === 0 && <p className="text-xs text-amber-700">هیچ دوربینی ثبت نشده است.</p>}

          <div className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs">
            <p className="flex items-center justify-between"><span className="text-muted-foreground">استریم</span><span className={selectedCamera?.streamUrl ? 'text-emerald-700' : 'text-red-600'}>{selectedCamera?.streamUrl ? 'تنظیم شده' : 'ندارد'}</span></p>
            <p className="flex items-center justify-between"><span className="text-muted-foreground">کالیبراسیون</span><span className={calibrated ? 'text-emerald-700' : 'text-red-600'}>{calibrated ? 'آماده' : 'ندارد'}</span></p>
            <p className="flex items-center justify-between"><span className="text-muted-foreground">وضعیت پروفایل</span><span>{profile ? (profile.enabled ? 'فعال' : 'غیرفعال') : 'تنظیم نشده'}</span></p>
          </div>

          {(profiles.data?.data ?? []).length > 0 && <div className="space-y-1">
            <p className="text-xs font-medium">دوربین‌های تنظیم‌شده</p>
            <div className="max-h-60 space-y-1 overflow-auto">
              {(profiles.data?.data ?? []).map(item => <button key={item.id} type="button" onClick={() => setCameraId(item.cameraId)} className={`w-full rounded-lg border p-2 text-right text-xs hover:bg-accent ${item.cameraId === cameraId ? 'border-primary bg-primary/5' : ''}`}>
                <span className="flex items-center justify-between gap-2"><span className="font-medium">{item.cameraName}</span><span className={item.enabled ? 'text-emerald-700' : 'text-muted-foreground'}>{item.enabled ? 'فعال' : 'غیرفعال'}</span></span>
                <span className="mt-0.5 block text-[10px] text-muted-foreground">{place(item)} · هر {item.countIntervalMinutes} دقیقه</span>
              </button>)}
            </div>
          </div>}
        </section>

        <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-semibold">{selectedCamera?.name ?? 'دوربین'}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{profile ? place(profile) : 'برای فعال‌سازی، محدوده پالت را مشخص کنید'}</p>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} className="size-4" />فعال</label>
          </div>

          {!calibrated && <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" />این دوربین کالیبره نشده است. تا کالیبراسیون انجام نشود، فعال‌سازی نمونه‌برداری ممکن نیست. <Link href="/camera-calibration" className="font-semibold underline">کالیبراسیون</Link></p>}

          <div className="space-y-2">
            <Label>محدوده پالت روی تصویر</Label>
            <p className="text-xs text-muted-foreground">چهار گوشه پالت را به ترتیب ساعتگرد از گوشه بالا-چپ کلیک کنید. اگر تصویر مرجع ندارید، درصدها را دستی وارد کنید.</p>
            <div className="relative min-h-48 overflow-hidden rounded-xl border bg-black/80">
              {snapshotUrl ? <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={snapshotUrl} alt="تصویر مرجع دوربین" className="block w-full" />
                <div className="absolute inset-0 cursor-crosshair" onClick={clickPreview}>
                  <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                    {corners.length === 4 && <polygon points={corners.map(point => `${point.x * 100},${point.y * 100}`).join(' ')} fill="rgba(16,185,129,0.18)" stroke="#10b981" strokeWidth="0.5" />}
                  </svg>
                  {corners.map((point, index) => <span key={index} style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow">{index + 1}</span>)}
                </div>
              </> : <div className="flex min-h-48 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-white/70">
                <ScanLine className="size-6" />
                <p>تصویر مرجع برای این دوربین ذخیره نشده است.</p>
                <p>از صفحه تحلیل میوه یک فریم زنده بگیرید یا درصد گوشه‌ها را دستی وارد کنید.</p>
              </div>}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {corners.map((point, index) => <div key={index} className="rounded-lg border p-2">
                <p className="mb-1 text-[10px] font-medium text-muted-foreground">گوشه {index + 1}</p>
                <div className="flex gap-1">
                  <Input aria-label={`گوشه ${index + 1} افقی`} type="number" min={0} max={100} step={0.5} value={Math.round(point.x * 1000) / 10} onChange={event => updatePoint(index, 'x', event.target.value)} className="h-8 text-xs" />
                  <Input aria-label={`گوشه ${index + 1} عمودی`} type="number" min={0} max={100} step={0.5} value={Math.round(point.y * 1000) / 10} onChange={event => updatePoint(index, 'y', event.target.value)} className="h-8 text-xs" />
                </div>
              </div>)}
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setCorners(DEFAULT_CORNERS)}><RotateCcw />بازنشانی محدوده</Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pallet-type">نوع پالت</Label>
              <select id="pallet-type" value={palletType} onChange={event => setPalletType(event.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                <option value="standard_large">استاندارد بزرگ</option>
                <option value="standard_small">استاندارد کوچک</option>
                <option value="crate">جعبه/کریت</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="zone-label">برچسب پالت / ناحیه شمارش</Label>
              <Input id="zone-label" value={zoneLabel} onChange={event => setZoneLabel(event.target.value)} placeholder="مثلاً پالت ورودی سمت راست" />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="count-interval">بازه شمارش و اندازه</Label>
              <select id="count-interval" value={countInterval} onChange={event => { const next = Number(event.target.value); setCountInterval(next); if (qualityInterval % next !== 0) setQualityInterval(next) }} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                {COUNT_INTERVALS.map(value => <option key={value} value={value}>هر {value} دقیقه</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quality-interval">بازه کیفیت</Label>
              <select id="quality-interval" disabled={!qualityEnabled} value={effectiveQuality} onChange={event => setQualityInterval(Number(event.target.value))} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-50">
                {options.map(value => <option key={value} value={value}>هر {value} دقیقه</option>)}
              </select>
              <p className="text-[11px] text-muted-foreground">فقط روی نوبت‌های شمارش اجرا می‌شود؛ باید مضربی از بازه شمارش باشد.</p>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={qualityEnabled} onChange={event => setQualityEnabled(event.target.checked)} className="size-4" />ارزیابی کیفیت فعال باشد</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={primaryForZone} onChange={event => setPrimaryForZone(event.target.checked)} className="size-4" />شمارش این دوربین در جمع کل لحاظ شود</label>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-xs">
            <p className="font-medium">بار اجرای این دوربین</p>
            <p className="mt-1 text-muted-foreground">{countsPerDay.toLocaleString('fa-IR')} شمارش در روز · {qualityPerDay.toLocaleString('fa-IR')} ارزیابی کیفیت در روز</p>
            {countsPerDay + qualityPerDay > 288 && <p className="mt-1 flex items-center gap-1 text-amber-800"><AlertTriangle className="size-3.5" />بار بالا؛ اجرای همه دوربین‌ها ممکن است از بازه عقب بماند.</p>}
          </div>

          {profile && <div className="rounded-lg border p-3 text-xs text-muted-foreground">
            <p>آخرین اجرا: {profile.lastScheduledAt ? new Date(profile.lastScheduledAt).toLocaleString('fa-IR') : '—'}</p>
            <p>آخرین موفقیت: {profile.lastSuccessAt ? new Date(profile.lastSuccessAt).toLocaleString('fa-IR') : '—'}</p>
            {profile.consecutiveFailures > 0 && <p className="mt-1 text-red-600">{profile.consecutiveFailures} شکست پیاپی: {profile.lastError}</p>}
          </div>}

          {message && <p className="flex items-center gap-2 rounded-lg border bg-muted/30 p-3 text-xs"><CheckCircle2 className="size-4" />{message}</p>}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending || !cameraId}>{save.isPending ? <Loader2 className="animate-spin" /> : <Save />}ذخیره تنظیمات</Button>
            <Button type="button" variant="outline" disabled={runNow.isPending || !profile} onClick={() => { setMessage(null); runNow.mutate() }}>{runNow.isPending ? <Loader2 className="animate-spin" /> : <Play />}اجرای نمونه الان</Button>
          </div>
          {profile && <p className="text-[11px] text-muted-foreground">اجرای دستی زمان‌بندی بعدی را تغییر نمی‌دهد و در پوشش گزارش، جدا از اجراهای زمان‌بندی‌شده محاسبه می‌شود.</p>}
        </form>
      </div>
    </div>
  )
}
