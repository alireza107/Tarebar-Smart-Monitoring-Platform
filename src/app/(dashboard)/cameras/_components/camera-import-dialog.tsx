'use client'

import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Download, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface ImportResultRow {
  row: number
  name: string
  status: 'created' | 'updated' | 'failed'
  reason?: string
}

interface ImportResponse {
  results: ImportResultRow[]
  summary: { created: number; updated: number; failed: number }
}

interface CameraImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: () => void
}

const CSV_TEMPLATE = `name,type,path,sourceUrl,sourceOnDemand,market,booth,status
دوربین ورودی,push,live/entrance-1,,true,,,
دوربین انبار,rtsp,live/warehouse-1,rtsp://admin:password@192.168.5.34:554/Streaming/Channels/101,true,,,
`

const JSON_TEMPLATE = {
  cameras: [
    {
      name: 'دوربین ورودی',
      type: 'push',
      path: 'live/entrance-1',
      sourceOnDemand: true,
      market: 'بازار مرکزی',
    },
    {
      name: 'دوربین انبار',
      type: 'rtsp',
      path: 'live/warehouse-1',
      sourceUrl: 'rtsp://admin:password@192.168.5.34:554/Streaming/Channels/101',
      sourceOnDemand: true,
      market: 'بازار مرکزی',
    },
  ],
}

function downloadFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

export function CameraImportDialog({ open, onOpenChange, onImported }: CameraImportDialogProps) {
  const qc = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResponse | null>(null)

  const importMutation = useMutation({
    mutationFn: async ({ content, format }: { content: string; format: 'json' | 'csv' }) => {
      const res = await fetch('/api/cameras/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, format }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error ?? 'خطا در ورود فایل دوربین‌ها')
      }
      const body = (await res.json()) as { data: ImportResponse }
      return body.data
    },
    onSuccess: data => {
      setResult(data)
      setError(null)
      qc.invalidateQueries({ queryKey: ['cameras'] })
      onImported()
      toast.success(
        `${data.summary.created} ایجاد، ${data.summary.updated} به‌روزرسانی، ${data.summary.failed} خطا`,
      )
    },
    onError: (e: Error) => setError(e.message),
  })

  function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    const format = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json'
    file.text().then(content => importMutation.mutate({ content, format }))
    event.target.value = ''
  }

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        onOpenChange(next)
        if (!next) {
          setError(null)
          setResult(null)
        }
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>ورود گروهی دوربین‌ها</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            یک فایل کامل JSON یا CSV بارگذاری کنید. هر ردیف جداگانه بررسی می‌شود و مسیر
            MediaMTX برای دوربین‌های RTSP به‌صورت خودکار ساخته می‌شود.
          </p>

          <div className="rounded-lg border bg-muted/30 p-3 text-xs leading-6">
            <p><strong>ستون‌های CSV:</strong> name, type (push/rtsp), path, sourceUrl, sourceOnDemand, field, market, booth, status</p>
            <p>برای دوربین Larix فقط name و path لازم است. برای دوربین RTSP، sourceUrl الزامی است.</p>
            <p>مکان را می‌توانید با نام (field/market/booth) یا شناسه (fieldId/marketId/boothId) بدهید.</p>
            <p className="text-amber-700">کالیبراسیون در فایل وارد نمی‌شود و باید برای هر دوربین جداگانه انجام شود.</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => downloadFile('cameras-template.csv', `\uFEFF${CSV_TEMPLATE}`, 'text/csv;charset=utf-8')}
            >
              <Download /> نمونه CSV
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadFile(
                  'cameras-template.json',
                  JSON.stringify(JSON_TEMPLATE, null, 2),
                  'application/json;charset=utf-8',
                )
              }
            >
              <Download /> نمونه JSON
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.csv,application/json,text/csv"
              hidden
              onChange={onFile}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => fileRef.current?.click()}
              disabled={importMutation.isPending}
            >
              <Upload />
              {importMutation.isPending ? 'در حال بررسی...' : 'انتخاب فایل'}
            </Button>
          </div>

          {error && <p className="text-sm text-red-500">{error}</p>}

          {result && (
            <div className="space-y-2">
              <p className="font-medium">
                نتیجه: {result.summary.created} ایجاد، {result.summary.updated} به‌روزرسانی،{' '}
                {result.summary.failed} خطا
              </p>
              <div className="max-h-64 overflow-y-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40">
                    <tr>
                      <th className="px-2 py-1.5 text-right">ردیف</th>
                      <th className="px-2 py-1.5 text-right">نام</th>
                      <th className="px-2 py-1.5 text-right">وضعیت</th>
                      <th className="px-2 py-1.5 text-right">توضیح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.results.map(item => (
                      <tr key={item.row} className="border-t">
                        <td className="px-2 py-1.5">{item.row}</td>
                        <td className="px-2 py-1.5">{item.name}</td>
                        <td className="px-2 py-1.5">
                          {item.status === 'created'
                            ? 'ایجاد شد'
                            : item.status === 'updated'
                              ? 'به‌روزرسانی شد'
                              : 'خطا'}
                        </td>
                        <td className="px-2 py-1.5 text-red-500">{item.reason ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
