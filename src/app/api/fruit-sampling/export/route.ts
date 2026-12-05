import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { forbidden, serverError, unauthorized, validationError } from '@/lib/api-responses'
import { csvResponse, jsonDownloadResponse, toCsv } from '@/lib/csv'
import { addDays, businessDate, businessRangeToUtc } from '@/lib/dates'
import { checkPermission, PermissionError, type Role } from '@/lib/permissions'
import { fruitSamplingService } from '@/modules/fruit-sampling/service'
import { fruitSamplingReportQuerySchema } from '@/modules/fruit-sampling/schema'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Export the per-camera aggregated fruit sampling report as CSV or JSON. */
export async function GET(request: NextRequest) {
  try {
    const session = await auth()
    if (!session) return unauthorized()
    checkPermission(session, 'report', 'read')

    const parsed = fruitSamplingReportQuerySchema.safeParse(
      Object.fromEntries(request.nextUrl.searchParams.entries()),
    )
    if (!parsed.success) return validationError(parsed.error)

    const report = await fruitSamplingService.report(
      session.user.id,
      session.user.role as Role,
      parsed.data,
    )

    const stamp = businessDate()

    if (request.nextUrl.searchParams.get('format') === 'json') {
      return jsonDownloadResponse(`fruit-sampling-${stamp}.json`, {
        exportedAt: new Date().toISOString(),
        range: report.range,
        summary: report.summary,
        cameras: report.cameras,
      })
    }

    // CSV: one row per camera — the most useful flat representation for spreadsheet work.
    const csv = toCsv(
      [
        'دوربین',
        'مکان',
        'بازار',
        'میدان',
        'بازه شمارش (دقیقه)',
        'آخرین شمارش',
        'زمان آخرین نمونه',
        'میانگین شمارش',
        'میانه شمارش',
        'کمینه شمارش',
        'بیشینه شمارش',
        'تعداد نمونه‌های شمارش',
        'میانه قطر (میلی‌متر)',
        'میانگین قطر (میلی‌متر)',
        'P10 قطر (میلی‌متر)',
        'P90 قطر (میلی‌متر)',
        'امتیاز تازگی',
        'درصد تازه',
        'درصد متوسط',
        'درصد فاسد',
        'تعداد ارزیابی کیفیت',
        'پوشش شمارش (٪)',
        'پوشش کیفیت (٪)',
        'اجراهای ناموفق',
        'هشدارها',
      ],
      report.cameras.map(camera => [
        camera.cameraName,
        camera.location.boothName ? `غرفه ${camera.location.boothName}` : '',
        camera.location.marketName ?? '',
        camera.location.fieldName ?? '',
        camera.countIntervalMinutes,
        camera.latest?.fruitCount ?? '',
        camera.latest?.at ? new Date(camera.latest.at).toISOString() : '',
        camera.counts.mean ?? '',
        camera.counts.median ?? '',
        camera.counts.min ?? '',
        camera.counts.max ?? '',
        camera.counts.samples,
        camera.size?.diameter_mm?.median ?? '',
        camera.size?.diameter_mm?.mean ?? '',
        camera.size?.diameter_mm?.p10 ?? '',
        camera.size?.diameter_mm?.p90 ?? '',
        camera.quality.freshnessScore ?? '',
        camera.quality.freshPercent ?? '',
        camera.quality.middlePercent ?? '',
        camera.quality.rottenPercent ?? '',
        camera.quality.samples,
        camera.coverage.countPercent ?? '',
        camera.coverage.qualityPercent ?? '',
        camera.coverage.failures,
        camera.flags.join('، '),
      ]),
    )
    return csvResponse(`fruit-sampling-${stamp}.csv`, csv)
  } catch (error) {
    if (error instanceof PermissionError) return forbidden()
    return serverError()
  }
}
