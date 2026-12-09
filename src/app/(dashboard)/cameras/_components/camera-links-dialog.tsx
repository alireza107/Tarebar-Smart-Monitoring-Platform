'use client'

import { useState } from 'react'
import { Copy, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { streamPath } from '@/modules/camera/stream'
import {
  hlsPlaybackUrl,
  larixRtmpUrl,
  publicRtspUrl,
  webrtcPlaybackUrl,
} from '@/modules/camera/public-urls'
import type { Camera } from '@/modules/camera/types'

interface CameraLinksDialogProps {
  camera: Camera | null
  onOpenChange: (open: boolean) => void
}

function CopyRow({ label, value, hint }: { label: string; value: string | null; hint?: string }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1_500)
    } catch {
      // Clipboard access can be blocked outside HTTPS; the value stays selectable.
    }
  }

  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-muted/40 px-2 py-1.5 text-xs" dir="ltr">
          {value || '—'}
        </code>
        {value && (
          <Button type="button" variant="outline" size="icon-sm" onClick={copy} title="کپی">
            {copied ? <Check /> : <Copy />}
          </Button>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function CameraLinksDialog({ camera, onOpenChange }: CameraLinksDialogProps) {
  const path = camera?.mediamtxPath ?? streamPath(camera?.streamUrl) ?? null

  return (
    <Dialog open={!!camera} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>لینک‌های دوربین: {camera?.name}</DialogTitle>
        </DialogHeader>

        {camera && path ? (
          <div className="space-y-3">
            <CopyRow
              label="مسیر MediaMTX"
              value={path}
              hint="این مسیر باید در Larix و آدرس پردازش یکسان باشد."
            />
            {camera.sourceType === 'PUSH' ? (
              <CopyRow
                label="آدرس انتشار Larix (RTMP)"
                value={larixRtmpUrl(path)}
                hint="این آدرس را در Larix Broadcaster وارد کنید."
              />
            ) : (
              <CopyRow
                label="آدرس RTSP دوربین (منبع)"
                value={camera.sourceUrl}
                hint="MediaMTX این آدرس را برای شما می‌خواند."
              />
            )}
            <CopyRow
              label="آدرس پردازش داخلی (داشبورد و تحلیل)"
              value={camera.streamUrl}
              hint="این مقدار در سامانه ذخیره شده است."
            />
            <CopyRow
              label="آدرس RTSP برای VLC / بررسی دستی"
              value={publicRtspUrl(path)}
            />
            <CopyRow label="WebRTC (WHEP)" value={webrtcPlaybackUrl(path)} />
            <CopyRow label="HLS" value={hlsPlaybackUrl(path)} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            برای این دوربین مسیر MediaMTX ثبت نشده است. آن را ویرایش کنید و مسیر استریم را وارد کنید.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
