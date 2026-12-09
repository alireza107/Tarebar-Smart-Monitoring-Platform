export type CameraStatus = 'ONLINE' | 'OFFLINE' | 'UNKNOWN'
export type CameraSourceType = 'PUSH' | 'RTSP'

export interface Camera {
  id: string
  name: string
  streamUrl: string | null
  status: CameraStatus
  sourceType: CameraSourceType
  sourceUrl: string | null
  mediamtxPath: string | null
  sourceOnDemand: boolean
  fieldId: string | null
  marketId: string | null
  boothId: string | null
  field: { id: string; name: string } | null
  market: { id: string; name: string } | null
  booth: { id: string; number: string } | null
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
  _count?: { regions: number }
  regions?: Array<{ region: { type: 'RESTRICTED_AREA' | 'QUEUE' } }>
}
