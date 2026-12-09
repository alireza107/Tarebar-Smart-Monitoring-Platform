# Camera Connection Guide — RTSP Cameras and Larix

This guide covers every supported way to connect a real RTSP/IP camera or a
Larix phone camera to the Tarebar dashboard. For each scenario it lists what
must be enabled on the remote server, the camera site, and the dashboard.

The short rule:

- **PUSH** — the camera or phone connects out to MediaMTX. Best for phones and
  remote sites that cannot accept inbound connections.
- **RTSP pull** — MediaMTX connects out to the camera. Best for fixed IP cameras
  that are reachable from the server.

The dashboard never talks to the camera directly. MediaMTX pulls or receives the
stream, then the browser reads it through WebRTC/WHEP, with HLS as fallback. The
CV service reads the same stream through RTSP.

```text
Larix / encoder ──RTMP or RTSP push──┐
                                     ├─> MediaMTX path ─┬─> RTSP ─> CV service
RTSP/IP camera ──RTSP pull───────────┘                  ├─> WHEP ─> dashboard
                                                       └─> HLS  ─> dashboard fallback
```

## Supported protocols

| Direction | Protocol | Supported | Notes |
|---|---|---|---|
| Camera → MediaMTX | RTMP push | Yes | Default Larix flow in the dashboard |
| Camera → MediaMTX | RTSP push | Yes | Larix or encoder pushes to `rtsp://server:8554/<path>` |
| MediaMTX → camera | RTSP pull | Yes | Dashboard camera type `RTSP`; uses TCP transport |
| MediaMTX → camera | RTSPS pull | Yes | Use `rtsps://...` if the camera supports TLS |
| Browser ← MediaMTX | WebRTC/WHEP | Yes | Lowest latency; needs UDP 8189 |
| Browser ← MediaMTX | HLS | Yes | TCP fallback; higher latency |
| CV service ← MediaMTX | RTSP | Yes | Internal URL `rtsp://mediamtx:8554/<path>` |
| Camera → MediaMTX | SRT push | Not enabled | MediaMTX supports it, but the current config and UI do not expose it |
| Browser → MediaMTX | WebRTC/WHIP publish | Not exposed | Browser publishing is not part of this flow |

The dashboard camera types map to:

- `PUSH`: MediaMTX path source is `publisher`. The phone or encoder must connect
  to MediaMTX. `sourceOnDemand` is disabled for this path.
- `RTSP`: MediaMTX path source is the camera URL. MediaMTX connects when a reader
  requests the path, if on-demand is enabled.

RTSP pull is configured with `rtspTransport: tcp`, so the server needs TCP access
to the camera RTSP port. It does not need the camera RTP UDP port range.

## Common concepts

### MediaMTX path

Every camera has a path such as `live/entrance-1`. The path is the same in:

- the Larix URL or camera source configuration;
- the dashboard camera record;
- the internal processing URL `rtsp://mediamtx:8554/live/entrance-1`;
- WebRTC and HLS playback URLs.

Paths are ASCII: letters, digits, `.`, `_`, `~`, `-`, and `/`. If the dashboard
generates a path from a Persian camera name, it uses `live/camera` and adds a
short suffix when that path is already taken.

### On-demand

With `sourceOnDemand: true`, MediaMTX opens the camera connection only when the
dashboard or CV service starts reading, then closes it after idle. This saves
bandwidth but does not solve network reachability.

A camera with on-demand may appear offline until a reader starts playback. This
is normal.

### Credentials

RTSP source credentials are stored on the camera record. The API returns
`sourceUrl` only to roles that can edit cameras. Read-only roles receive
`sourceUrl: null`.

If a password contains URL-reserved characters (`@`, `:`, `/`, `?`, `#`, `%`),
percent-encode it in the source URL. Example: password `Aa@123` becomes
`Aa%40123`.

## Port reference

| Port | Protocol | Purpose | Exposure |
|---|---|---|---|
| 1935/TCP | RTMP | Larix or encoder ingest | Public only if remote publishers exist |
| 8554/TCP | RTSP | RTSP publish, dashboard/CV read | LAN only, unless remote RTSP publishers exist |
| 8889/TCP | HTTP | WebRTC/WHEP signaling | Public if remote browsers exist |
| 8189/UDP | UDP | WebRTC media | Public if remote browsers exist |
| 8888/TCP | HTTP | Low-latency HLS fallback | Public if remote browsers exist |
| 9997/TCP | HTTP | MediaMTX Control API | Localhost or Docker network only |
| 443/TCP | HTTPS | Dashboard and TLS proxy | Public as needed |
| 3000/TCP | HTTP | Dashboard in development | LAN/VPN only |

Do not expose PostgreSQL `5432`, the analytics API `8000`, or the fruit API
`8010` to the internet.

## Common RTSP source URL patterns

Camera vendors use different stream paths. Confirm the exact URL in the camera
web UI, NVR channel settings, or ONVIF discovery tool.

| Brand | Main stream | Sub stream |
|---|---|---|
| Hikvision | `rtsp://user:pass@IP:554/Streaming/Channels/101` | `.../102` |
| Dahua | `rtsp://user:pass@IP:554/cam/realmonitor?channel=1&subtype=0` | `...&subtype=1` |
| Axis | `rtsp://user:pass@IP:554/axis-media/media.amp` | Use camera profile URL |
| Reolink | `rtsp://user:pass@IP:554/h264Preview_01_main` | `..._sub` |
| Generic ONVIF | Check the camera's RTSP/ONVIF settings | Check the camera's settings |

A substream is usually enough for CV processing and reduces server load. Use the
main stream when calibration or analytics needs full resolution.

## Scenario 1 — RTSP camera on the same LAN as the server

Typical case: dashboard server and camera are on `192.168.5.0/24`.

**Server enable:** nothing public. The Docker host must be able to route to the
camera. MediaMTX normally reaches the LAN through the Docker bridge and host
routing.

**Camera enable:** allow TCP `554` from the Docker host IP.

**Dashboard:**

1. Open **تنظیمات → منابع دوربین** (`/cameras`).
2. Click **افزودن دوربین**.
3. Choose **دوربین IP / RTSP**.
4. Enter the source URL:
   `rtsp://admin:Aa123456@192.168.5.34:554/Streaming/Channels/101`
5. Leave the path empty or enter `live/entrance-1`.
6. Keep on-demand enabled unless the camera must stay connected.
7. Save.

**Check from the server host:**

```bash
nc -vz 192.168.5.34 554
ffprobe -rtsp_transport tcp -v error \
  -i "rtsp://admin:Aa123456@192.168.5.34:554/Streaming/Channels/101" \
  -show_streams
```

If `nc` succeeds but `ffprobe` fails, the port is open but the URL, credentials,
or camera stream path is wrong.

## Scenario 2 — RTSP camera on another VLAN or routed LAN

The camera is reachable through a router or layer-3 switch, not directly on the
server subnet.

**Server enable:** firewall rule allowing the Docker host or the Docker subnet to
reach camera `IP:554`. If the docker host has multiple interfaces, verify the
route:

```bash
ip route get 10.20.30.40
```

**Camera network enable:** allow TCP `554` from the server IP. No port forwarding
is needed because the camera has a private but routable address.

**Dashboard:** same as Scenario 1, but use the camera's routed IP.

## Scenario 3 — RTSP camera at a remote site, site-to-site VPN

Recommended for remote fixed cameras.

**Remote server enable:**

- A VPN peer or VPN client (WireGuard, Tailscale, ZeroTier, or router
  site-to-site VPN).
- A route to the camera subnet.
- Firewall allowing the server to reach the camera `IP:554` through the tunnel.

**Camera site enable:**

- VPN on the camera-site router, or a Tailscale subnet router.
- Allow the server VPN address to reach camera `IP:554`.

**Dashboard:** use the camera address as seen from the server, usually the
camera's private IP:

```text
rtsp://admin:password@10.20.30.40:554/Streaming/Channels/101
```

No public camera port is exposed. All traffic stays inside the VPN.

Tailscale subnet-router pattern:

```bash
# On a small always-on device at the camera site
sudo tailscale up --advertise-routes=10.20.30.0/24
# Approve the route in the Tailscale admin console
```

Then from the server:

```bash
tailscale ping 10.20.30.40
```

## Scenario 4 — RTSP camera behind NAT, server has internet access

The camera site cannot run a VPN, but its router can forward a port.

**Camera site enable:**

- Static public IP or DDNS name.
- Port forward TCP `554` on the router to the camera `IP:554`.
- Optional: change the external port, for example `1554` → camera `554`.
- Restrict the forward to the server's public IP if the server IP is fixed.

**Remote server enable:**

- Outbound access to the camera site public IP/DDNS on the forwarded port.
- No inbound server port is needed for RTSP pull.

**Dashboard source URL:**

```text
rtsp://admin:password@camera-site.example.com:1554/Streaming/Channels/101
```

**Security warning:** exposing RTSP directly to the internet is risky. Prefer a
VPN. If port forwarding is required, use a strong camera password, restrict the
source IP, keep camera firmware updated, and use `rtsps://` or a VPN when
possible. Never expose a camera with default credentials.

Verify from the server:

```bash
nc -vz camera-site.example.com 1554
ffprobe -rtsp_transport tcp -v error \
  -i "rtsp://admin:password@camera-site.example.com:1554/Streaming/Channels/101" \
  -show_streams
```

## Scenario 5 — RTSP camera cannot accept inbound connections

The camera or its site forbids inbound access. RTSP pull is impossible. Push
from a local device instead.

**Create the camera in the dashboard as `PUSH`**, for example
`live/warehouse-1`. Then run a local relay that reads RTSP and pushes RTMP to the
remote server:

```bash
ffmpeg -rtsp_transport tcp \
  -i "rtsp://admin:password@192.168.5.34:554/Streaming/Channels/101" \
  -c copy -f flv \
  "rtmp://media.example.com:1935/live/warehouse-1"
```

If MediaMTX publish authentication is enabled:

```bash
ffmpeg -rtsp_transport tcp \
  -i "rtsp://admin:password@192.168.5.34:554/Streaming/Channels/101" \
  -c copy -f flv \
  "rtmp://larix:strong-password@media.example.com:1935/live/warehouse-1"
```

**Camera site enable:** outbound TCP `1935` to the server.

**Remote server enable:** RTMP ingest and playback ports, as in Scenario 7.

If the camera itself supports RTMP push, use the camera push feature directly
and skip `ffmpeg`. If the camera only sends H.265, transcode to H.264 for browser
WebRTC compatibility:

```bash
ffmpeg -rtsp_transport tcp -i "rtsp://..." \
  -c:v libx264 -preset veryfast -tune zerolatency -g 30 -f flv \
  "rtmp://media.example.com:1935/live/warehouse-1"
```

## Scenario 6 — Larix phone on the same LAN as the server

**Server enable:** nothing public. Open only LAN ports:

- `1935/TCP` for RTMP;
- `8889/TCP` and `8189/UDP` for WebRTC;
- `8888/TCP` if HLS fallback is needed.

**Dashboard:**

1. Add camera.
2. Choose **موبایل / Larix** (`PUSH`).
3. Path example: `live/phone-1`.
4. Save.
5. Copy the RTMP URL from **لینک‌ها**.

**Larix:** use `rtmp://SERVER_LAN_IP:1935/live/phone-1`, H.264, 1–2 second
keyframe interval.

## Scenario 7 — Larix phone to a public remote server

Typical case: cloud VPS with a public IP or DNS name.

**Remote server enable:**

- DNS record, for example `media.example.com`.
- Firewall/security group inbound:
  - `1935/TCP` RTMP;
  - `8889/TCP` WHEP signaling;
  - `8189/UDP` WebRTC media;
  - `8888/TCP` HLS fallback;
  - `443/TCP` dashboard and TLS proxy.
- Docker publishes the UDP port, not only TCP.
- MediaMTX configuration advertises the public host:

```dotenv
NEXT_PUBLIC_MEDIAMTX_RTMP_URL=rtmp://media.example.com:1935
NEXT_PUBLIC_MEDIAMTX_WEBRTC_URL=https://media.example.com
NEXT_PUBLIC_MEDIAMTX_HLS_URL=https://media.example.com/hls
MEDIAMTX_WEBRTC_HOST=media.example.com
```

`NEXT_PUBLIC_` values are baked into production frontend images. Rebuild the
frontend image after changing them.

**TLS:** a dashboard served over HTTPS cannot load HTTP WebRTC/HLS. Terminate
TLS on a reverse proxy and route:

- `https://media.example.com/live/.../whep` → `mediamtx:8889`
- `https://media.example.com/hls/...` → `mediamtx:8888`

**Dashboard:** add `PUSH` camera with path `live/phone-1`. The links dialog shows:

```text
rtmp://media.example.com:1935/live/phone-1
```

**Larix:** paste that URL into Larix, select H.264, and start broadcasting.

**Public-server publishing security:** the repository config allows anonymous
publishers for LAN simplicity. Before exposing `1935` to the internet, replace
the anonymous publish permission with a password-protected publisher:

```yaml
authInternalUsers:
  # Password-protected publisher.
  - user: larix
    pass: change-this-to-a-long-random-password
    ips: []
    permissions:
      - action: publish
        path: ~^live/

  # Browsers can still read WebRTC/HLS playback paths.
  - user: any
    pass:
    ips: []
    permissions:
      - action: read
      - action: playback

  # Keep the Control API on localhost/Docker network only.
  - user: any
    pass:
    ips: ['127.0.0.1', '::1']
    permissions:
      - action: api
      - action: metrics
      - action: pprof
```

If the dashboard app container must reach the API through a Docker bridge
network, add that bridge range to the API user's `ips`, for example
`172.16.0.0/12`. Keep port `9997` bound to `127.0.0.1` on the host.

Larix URL with credentials:

```text
rtmp://larix:change-this-to-a-long-random-password@media.example.com:1935/live/phone-1
```

The publish path regex `~^live/` means the publish path must start with `live/`.
Generated dashboard paths do. If you enter a path without that prefix, change the
regex or use another path.

## Scenario 8 — Larix phone to a server without public inbound access

The server is behind NAT, CGNAT, or a firewall that cannot accept inbound
connections. A direct RTMP push cannot reach it.

**Options:**

1. **VPN on phone and server** — Tailscale or WireGuard. Larix pushes to the
   server's VPN address:

   ```text
   rtmp://100.x.y.z:1935/live/phone-1
   ```

   This works because the phone initiates an outbound VPN connection and the
   traffic reaches the server inside the tunnel.

2. **Site-to-site or client VPN with routed access** — same result. Use the
   server address reachable through the VPN.

3. **TCP reverse tunnel** — `frp`, `rathole`, SSH reverse tunnel, or a small VPS
   relay can forward `1935` to the private server. This is enough for RTMP
   ingest. WebRTC also needs UDP `8189`; if the tunnel is TCP-only, browser
   playback must use HLS, and HLS port `8888` must also be tunneled or proxied.

4. **Public VPS relay** — the phone pushes to the VPS, and the VPS forwards to the
   private server or hosts MediaMTX directly.

**Server enable:** VPN or tunnel endpoint. No public RTMP port.

**Phone enable:** VPN client or reachable tunnel address.

**Dashboard:** set the public URLs to the VPN or tunnel host so the generated
Larix URL is correct:

```dotenv
NEXT_PUBLIC_MEDIAMTX_RTMP_URL=rtmp://vpn-server-address:1935
```

If dashboard users are also remote, they need access to the dashboard and
MediaMTX playback ports through the same VPN or a separate HTTPS proxy.

## Scenario 9 — Remote server and remote camera, both private

Use a VPN between the two sites. Do not expose the camera publicly.

**Camera site:**

- VPN gateway or Tailscale subnet router.
- Route for the camera subnet.
- Firewall allow the server VPN address to camera `IP:554`.

**Remote server:**

- VPN client/peer.
- Route to the camera subnet.
- Outbound firewall allowed through the tunnel.

**Dashboard:** add camera as `RTSP` with the camera private IP reachable through
the VPN, for example `rtsp://admin:pass@10.20.30.40:554/...`.

## Remote server checklist

For a public remote server, enable only what the scenario needs:

| Scenario | Public TCP | Public UDP | Notes |
|---|---|---|---|
| RTSP pull from same LAN | none | none | Camera port 554 open only to server |
| RTSP pull from remote NAT camera | none on server | none | Camera site forwards TCP 554 |
| RTSP camera over VPN | VPN port only | VPN port only | No media ports public |
| Larix → public server | 1935, 8889, 8888, 443 | 8189 | TLS proxy for HTTPS dashboard |
| Larix → private server | VPN/tunnel only | VPN/tunnel only | HLS if tunnel is TCP-only |
| Camera-site relay to public server | 1935, 8889, 8888, 443 | 8189 | Camera site needs outbound 1935 |
| Browser on LAN only | 1935 | 8189 | 8889/8888 LAN only |

Always keep `9997` (Control API), `5432` (PostgreSQL), and internal AI service
ports off the public internet.

## Dashboard operations

### Add one camera

1. Open **تنظیمات → منابع دوربین** (`/cameras`).
2. Click **افزودن دوربین**.
3. Choose **موبایل / Larix** (`PUSH`) or **دوربین IP / RTSP** (`RTSP`).
4. Enter a name.
5. For `RTSP`, enter the source URL. For `PUSH`, no source URL is needed.
6. Optionally set the MediaMTX path. Empty means automatic generation.
7. Optionally attach field, market, or booth.
8. Save and use **لینک‌ها** to copy the ingest/playback URLs.

### Bulk import

Use **ورود فایل** with JSON or CSV. Download the sample from the dialog.

CSV columns:

```text
name,type,path,sourceUrl,sourceOnDemand,field,market,booth,status
دوربین ورودی,push,live/entrance-1,,true,,,
دوربین انبار,rtsp,live/warehouse-1,rtsp://admin:pass@192.168.5.34:554/...,true,,,
```

Rules:

- `type` is `push` or `rtsp`.
- `sourceUrl` is required for `rtsp`.
- Location can use names (`field`, `market`, `booth`) or ids (`fieldId`,
  `marketId`, `boothId`).
- A row matching an existing path, or the same name and location, is updated.
- Each row succeeds or fails independently; the dialog shows the reason.
- Calibration is not imported. Calibrate each camera separately in
  **کالیبراسیون دوربین**.

### After a MediaMTX restart

MediaMTX keeps Control API changes in memory. The dashboard re-applies managed
paths on app start, and the **همگام‌سازی MediaMTX** button on `/cameras` restores
them after a MediaMTX-only restart. Static paths in `mediamtx.yml` are not
managed by the dashboard.

## Reverse proxy and TLS notes

If the dashboard is served over HTTPS, WebRTC and HLS must also be HTTPS.

Example public URL layout:

```dotenv
NEXT_PUBLIC_APP_URL=https://dashboard.example.com
NEXT_PUBLIC_MEDIAMTX_RTMP_URL=rtmp://media.example.com:1935
NEXT_PUBLIC_MEDIAMTX_WEBRTC_URL=https://media.example.com
NEXT_PUBLIC_MEDIAMTX_HLS_URL=https://media.example.com/hls
MEDIAMTX_WEBRTC_HOST=media.example.com
```

Reverse proxy requirements:

- Proxy WebSocket/HTTP traffic for WHEP on `8889`.
- Proxy HLS with correct MIME types for `.m3u8` and `.ts` files.
- Preserve CORS headers, or let MediaMTX answer CORS directly.
- Do not strip the `/live/<path>/whep` path.
- Allow UDP `8189` from browsers to the server. If UDP is blocked, browsers
  fall back to HLS.

A common failure is setting `MEDIAMTX_WEBRTC_HOST` to the Docker container name.
Browsers cannot resolve that name. Use the public DNS name or public IP.

## Troubleshooting

### Control API returns `401 authentication error`

The dashboard cannot add paths. Add `action: api` for the network where the app
container connects. Keep the API port bound to `127.0.0.1` on the host.

### Camera shows offline after creation

Check:

```bash
docker compose logs -f mediamtx
nc -vz CAMERA_IP 554
ffprobe -rtsp_transport tcp -v error -i "rtsp://..." -show_streams
```

For an on-demand camera, start playback first. MediaMTX may not connect until a
reader asks for the path.

### Larix says connected but dashboard is offline

The path in Larix and the dashboard must match exactly, including case and
slashes. Check MediaMTX logs for the published path.

### WebRTC never plays

Check all of these:

- `8189/UDP` is open in the cloud firewall and Docker publishes it as UDP.
- `MEDIAMTX_WEBRTC_HOST` is the public DNS/IP, not `mediamtx`.
- Dashboard and WebRTC use the same scheme (both HTTPS, or both HTTP).
- Browser console shows no mixed-content or CORS error.
- HLS URL works as a fallback.

### HLS returns 404

Check the base URL. For path `live/phone-1`, HLS is:

```text
<NEXT_PUBLIC_MEDIAMTX_HLS_URL>/live/phone-1/index.m3u8
```

### Path conflict

A `409` means the path is already used by another camera or a static YAML path.
Choose another path, or remove the static entry if the dashboard should manage
it.

### Camera video is H.265 and WebRTC fails

Use H.264 from the camera or Larix. Browsers commonly cannot decode H.265 over
WebRTC. Transcode with `ffmpeg` if the camera cannot output H.264.

### RTSP URL contains special characters

Percent-encode reserved characters in the password, or set the camera to a
simple strong password without URL-reserved characters.

## Security checklist

Before exposing any port to the internet:

- Use a long random publish password.
- Remove anonymous publish access.
- Restrict publish paths with a regex.
- Keep `9997`, `5432`, `8000`, and `8010` private.
- Use HTTPS for the dashboard, WebRTC signaling, and HLS.
- Prefer VPN over public RTSP port forwarding.
- Restrict camera port forwarding to the server public IP.
- Keep camera and MediaMTX firmware updated.
- Use H.264 for browser playback.
- Rotate credentials after sharing a test URL.
- Monitor MediaMTX logs for unexpected publishers.

## Related documents

- [Live-Cameras-MediaMTX.md](Live-Cameras-MediaMTX.md) — configuration,
  dashboard camera provisioning, bulk import, and deployment details.
- [System-Specification.md](System-Specification.md) — platform architecture.
