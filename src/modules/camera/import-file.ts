export class CameraImportFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CameraImportFileError'
  }
}

const HEADER_ALIASES: Record<string, string> = {
  name: 'name',
  cameraname: 'name',
  'نام': 'name',
  'نامدوربین': 'name',
  type: 'type',
  sourcetype: 'type',
  'نوع': 'type',
  path: 'path',
  mediamtxpath: 'path',
  streamkey: 'path',
  'مسیر': 'path',
  'مسیراستریم': 'path',
  sourceurl: 'sourceUrl',
  source: 'sourceUrl',
  rtsp: 'sourceUrl',
  url: 'sourceUrl',
  cameraurl: 'sourceUrl',
  'آدرس': 'sourceUrl',
  'آدرسدوربین': 'sourceUrl',
  sourceondemand: 'sourceOnDemand',
  ondemand: 'sourceOnDemand',
  'تقاضا': 'sourceOnDemand',
  status: 'status',
  'وضعیت': 'status',
  field: 'field',
  fieldname: 'field',
  'میدان': 'field',
  market: 'market',
  marketname: 'market',
  'بازار': 'market',
  booth: 'booth',
  boothnumber: 'booth',
  'غرفه': 'booth',
  fieldid: 'fieldId',
  marketid: 'marketId',
  boothid: 'boothId',
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, '')
}

function parseBoolean(value: string): boolean | undefined {
  const text = value.trim().toLowerCase()
  if (!text) return undefined
  if (['true', '1', 'yes', 'y', 'on', 'بله', 'فعال'].includes(text)) return true
  if (['false', '0', 'no', 'n', 'off', 'خیر', 'غیرفعال'].includes(text)) return false
  return undefined
}

function normalizeType(value: string): string | undefined {
  const text = value.trim().toLowerCase()
  if (!text) return undefined
  if (['rtsp', 'ip', 'camera', 'ipcamera', 'دوربین'].includes(text)) return 'rtsp'
  if (['push', 'larix', 'phone', 'mobile', 'موبایل'].includes(text)) return 'push'
  return text
}

/** RFC 4180 CSV parser (quoted commas, escaped quotes and newlines). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1
      row.push(field)
      // Ignore blank lines (but keep rows with real empty values).
      if (row.some(cell => cell.trim() !== '')) rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }

  row.push(field)
  if (row.some(cell => cell.trim() !== '')) rows.push(row)
  return rows
}

function csvRowsToObjects(text: string): Record<string, unknown>[] {
  const [headers, ...rows] = parseCsv(text.replace(/^\uFEFF/, ''))
  if (!headers?.length) throw new CameraImportFileError('فایل CSV خالی است')

  const keys = headers.map(header => HEADER_ALIASES[normalizeHeader(header)] ?? normalizeHeader(header))
  if (!keys.includes('name')) {
    throw new CameraImportFileError('ستون name در فایل CSV پیدا نشد')
  }

  return rows.map(row => {
    const item: Record<string, unknown> = {}
    keys.forEach((key, index) => {
      const value = (row[index] ?? '').trim()
      if (!value) return
      if (key === 'sourceOnDemand') {
        const parsed = parseBoolean(value)
        if (parsed !== undefined) item[key] = parsed
      } else if (key === 'type') {
        item[key] = normalizeType(value)
      } else {
        item[key] = value
      }
    })
    return item
  })
}

/**
 * Parse a complete camera file. Accepted shapes:
 *  - JSON array of cameras
 *  - JSON object `{ "cameras": [...] }`
 *  - CSV with a header row
 */
export function parseCameraImportContent(
  content: string,
  format?: 'json' | 'csv',
): unknown[] {
  const text = content.trim()
  if (!text) throw new CameraImportFileError('فایل ورودی خالی است')

  const isJson = format === 'json' || (!format && (text.startsWith('{') || text.startsWith('[')))
  if (isJson) {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new CameraImportFileError('فایل JSON نامعتبر است')
    }
    if (Array.isArray(parsed)) return parsed
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as { cameras?: unknown }).cameras)
    ) {
      return (parsed as { cameras: unknown[] }).cameras
    }
    throw new CameraImportFileError('JSON باید آرایه دوربین‌ها یا { "cameras": [...] } باشد')
  }

  return csvRowsToObjects(text)
}
