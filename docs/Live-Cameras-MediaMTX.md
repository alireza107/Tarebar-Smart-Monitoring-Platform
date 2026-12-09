# Live cameras with MediaMTX

For LAN, VPN, NAT, public-server, and remote-camera scenarios with the exact
ports and firewall rules, see
[Camera-Connection-Guide.md](Camera-Connection-Guide.md).

MediaMTX is the protocol boundary for live cameras. The platform stores and
hands the CV service one normalized RTSP URL; browser playback is derived from
the same path through WebRTC/WHEP, with low-latency HLS as a fallback.

```text
Larix (RTMP or RTSP) ─┐
                      ├─> MediaMTX path ─┬─> RTSP ─> OpenCV / AI pipeline
RTSP/IP camera ───────┘                  └─> WebRTC ─> monitoring dashboard
                                                   └─> HLS fallback
```

## Start the stack

From `Tarebar-Smart-Monitoring-Platform`:

```bash
cp .env.dev .env.dev.local  # optional; edit .env.dev in place for LAN IPs
# Set AUTH_SECRET. For LAN access, also set the three MediaMTX host values below.
docker compose -f docker-compose.dev.yml --env-file .env.dev up -d --build
docker compose -f docker-compose.dev.yml --env-file .env.dev exec app npx prisma db seed
```

When the dashboard is opened from another computer or phone, replace
`192.168.1.20` with the Docker host's LAN address:

```dotenv
NEXT_PUBLIC_MEDIAMTX_WEBRTC_URL=http://192.168.1.20:8889
NEXT_PUBLIC_MEDIAMTX_HLS_URL=http://192.168.1.20:8888
MEDIAMTX_WEBRTC_HOST=192.168.1.20
```

These `NEXT_PUBLIC_` values are read at runtime in the development container
(`next dev`). Restart `app` after changing them. Production images bake the
same variables in at `next build`; a new frontend image is required.

## Larix Broadcaster setup (dashboard-managed)

1. Connect the phone and Docker host to the same reachable network.
2. Open **تنظیمات → منابع دوربین** (page `/cameras`) and click
   **افزودن دوربین**. Keep the connection type **موبایل / Larix (PUSH)**.
3. Enter a name. Leave **مسیر استریم** empty to generate a path, or enter one
   such as `live/mobile-1`.
4. Save. The **لینک‌ها** dialog shows the exact RTMP URL for Larix, for example
   `rtmp://192.168.1.20:1935/live/mobile-1`.
5. Paste that URL into Larix, select H.264 video (AAC audio optional), and start
   broadcasting. A 1–2 second keyframe interval is recommended; H.265 commonly
   cannot be decoded by browsers through WebRTC.

The dashboard creates the MediaMTX path through the Control API and stores the
matching processing URL, for example `rtsp://mediamtx:8554/live/mobile-1`. No
manual YAML edit is needed. Add MediaMTX authentication and TLS before exposing
ingest to an untrusted network.

The monitoring page probes the exact RTSP path every 30 seconds. It reports a
path without a publisher as offline. The player attempts WebRTC three times,
then falls back to HLS, and offers a manual reconnect if both fail.

## Live AI/CV processing

For an online camera, click **Select live analysis** on its monitoring card.
Choose human detection, tracking, people counting, movement/dwell heatmap, or
automatic vertical-queue analysis. The authenticated Next.js route reads the
camera's stored RTSP URL and creates the selected stream job in the FastAPI
service. Job state, processed live preview, metrics, cancellation, and artifacts
use the existing Analytics page. One task is run per camera-card request so the
preview and metrics have a clear owner. The card starts a bounded
1,800-processed-frame session (about ten minutes at the default 30 FPS source
and frame stride 10) so one click cannot occupy the only worker or grow an
artifact indefinitely; it can be started again when needed.

Restricted-area and configured-queue analytics are not shown as live choices
until camera-specific polygons and service points are stored. The stream API
rejects these geometry-dependent presets when no camera YAML is available.

The FastAPI endpoint can also run several live analytics in one shared pipeline.
Detection and tracking run once, and the selected modules reuse their results:

```bash
curl -X POST http://localhost:8000/api/v1/stream-jobs \
  -H 'Content-Type: application/json' \
  -d '{
    "stream_url":"rtsp://mediamtx:8554/mobile-1",
    "application_ids":["people_counting","heatmap","vertical_queue"],
    "camera_id":"mobile-1",
    "max_frames":1000
  }'
```

`application_ids` accepts one or more of `people_counting`, `heatmap`, and
`vertical_queue`. The older singular `application_id` contract remains
available for compatibility, but the two fields must not be sent together.

Omit `max_frames` for a job that runs until cancelled or until the source ends.
Configured analytics that need polygons still require camera YAML and are not
accepted by the JSON stream endpoint yet.

## Adding a real RTSP/IP camera

In **تنظیمات → منابع دوربین** (`/cameras`), click **افزودن دوربین** and choose
**دوربین IP / RTSP**. Enter:

- a name;
- the camera RTSP URL, credentials included, for example
  `rtsp://admin:Aa123456@192.168.5.34:554/Streaming/Channels/101`;
- an optional MediaMTX path. Empty means the dashboard generates one;
- whether MediaMTX should connect on demand.

Save. The dashboard adds a path to MediaMTX with this camera as its `source` and
stores `rtsp://mediamtx:8554/<path>` as the platform processing URL. The
dashboard, health check, CV pipeline and WebRTC playback use the same path, so
they need no extra configuration.

RTSP source credentials are stored on the camera record and returned only to
roles that may edit cameras. Read-only roles receive `sourceUrl: null`.

### Bulk import

**ورود فایل** accepts a complete JSON or CSV file. Download the sample file from
the import dialog. CSV columns:

```text
name,type,path,sourceUrl,sourceOnDemand,field,market,booth,status
دوربین ورودی,push,live/entrance-1,,true,,,
دوربین انبار,rtsp,live/warehouse-1,rtsp://admin:pass@192.168.5.34:554/...,true,,,
```

- `type` is `push` (Larix) or `rtsp`.
- `sourceUrl` is required for `rtsp`.
- Location can be given by names (`field`, `market`, `booth`) or ids
  (`fieldId`, `marketId`, `boothId`). Booth numbers are unique inside a market.
- A row with an existing `path`, or the same name and location, is updated; other
  rows are created. Every row succeeds or fails independently and the dialog
  shows the reason for each failure.
- Calibration is intentionally not imported: each camera must still be
  calibrated one by one in **کالیبراسیون دوربین**.

### Manual YAML fallback

The Control API keeps path changes in memory. The dashboard re-applies all
managed paths on every app start, and the **همگام‌سازی MediaMTX** button does the
same after a MediaMTX-only restart. If you prefer a static configuration, the old
manual entry still works:

```yaml
paths:
  entrance-1:
    source: rtsp://camera-user:camera-password@10.0.0.50/live
    sourceOnDemand: true
  all_others:
```

Then store `rtsp://mediamtx:8554/entrance-1` on the Camera record. A static path
is not managed by the dashboard, so deleting that camera will not remove it.

## Ports and network notes

| Port | Protocol | Purpose |
|---|---|---|
| 1935/TCP | RTMP | Larix ingest |
| 8554/TCP | RTSP | publisher/read and CV input |
| 8889/TCP | HTTP/WHEP | WebRTC signaling |
| 8189/UDP | ICE/UDP | WebRTC media |
| 8888/TCP | HTTP | low-latency HLS fallback |
| 8000/TCP | HTTP | video analytics API |
| 9997/TCP | HTTP | MediaMTX Control API, bound to localhost only |

Allow 1935/TCP, 8889/TCP, 8189/UDP, and optionally 8888/TCP through the host
firewall for LAN clients. WebRTC across NAT normally needs a public address and
port-forwarding for 8189/UDP, or a STUN/TURN server configured in MediaMTX.

An HTTPS dashboard cannot load plain HTTP WebRTC/HLS endpoints because browsers
block mixed content. In production, terminate TLS for ports 8889 and 8888 (or
reverse proxy them under HTTPS), set the two public URL variables to `https://`,
and restrict MediaMTX CORS/authentication for the deployment origin.
