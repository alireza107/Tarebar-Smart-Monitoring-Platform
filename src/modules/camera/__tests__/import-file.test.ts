import { describe, expect, it } from 'vitest'
import { parseCameraImportContent, parseCsv } from '../import-file'

describe('camera import file parser', () => {
  it('parses a JSON array and a { cameras } envelope', () => {
    expect(parseCameraImportContent('[{"name":"A"}]')).toEqual([{ name: 'A' }])
    expect(parseCameraImportContent('{"cameras":[{"name":"B"}]}')).toEqual([
      { name: 'B' },
    ])
  })

  it('parses CSV headers, booleans and quoted commas', () => {
    const rows = parseCameraImportContent(
      '\uFEFFname,type,path,sourceUrl,sourceOnDemand,market\n' +
        '"دوربین ورودی",push,live/entrance-1,,true,"بازار مرکزی, شرقی"\n',
      'csv',
    )

    expect(rows).toEqual([
      {
        name: 'دوربین ورودی',
        type: 'push',
        path: 'live/entrance-1',
        sourceOnDemand: true,
        market: 'بازار مرکزی, شرقی',
      },
    ])
  })

  it('accepts Persian headers and RTSP type aliases', () => {
    const rows = parseCameraImportContent(
      'نام,نوع,مسیر,آدرس\nدوربین انبار,IP,live/warehouse-1,rtsp://admin:pass@10.0.0.5/live',
      'csv',
    )

    expect(rows[0]).toMatchObject({
      name: 'دوربین انبار',
      type: 'rtsp',
      path: 'live/warehouse-1',
      sourceUrl: 'rtsp://admin:pass@10.0.0.5/live',
    })
  })

  it('handles escaped quotes and newlines inside CSV fields', () => {
    const rows = parseCsv('name,market\n"A ""quoted""","line1\nline2"')
    expect(rows[0]).toEqual(['name', 'market'])
    expect(rows[1]).toEqual(['A "quoted"', 'line1\nline2'])
  })

  it('rejects invalid files', () => {
    expect(() => parseCameraImportContent('not json', 'json')).toThrow()
    expect(() => parseCameraImportContent('foo,bar\n1,2', 'csv')).toThrow('name')
    expect(() => parseCameraImportContent('  ', 'json')).toThrow()
  })
})
