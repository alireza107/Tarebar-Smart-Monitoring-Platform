export interface SizeSummary {
  count: number
  mean: number
  median: number
  min: number
  max: number
  p10: number
  p90: number
}

export interface SizeHistogramBucket {
  from_mm: number
  to_mm: number
  count: number
}

export interface RunSizeStatistics {
  count: number
  diameter_mm: SizeSummary | null
  width_mm: SizeSummary | null
  length_mm: SizeSummary | null
  histogram: SizeHistogramBucket[]
}

export interface FruitFrameLike {
  num_fruits?: number | null
  fruits?: Array<{
    size?: {
      width_mm?: number | null
      length_mm?: number | null
      equivalent_diameter_mm?: number | null
    } | null
  }> | null
}

const HISTOGRAM_BUCKET_MM = 2
const HISTOGRAM_MAX_MM = 220

function clean(values: Array<number | null | undefined>): number[] {
  return values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0
  const position = (sorted.length - 1) * fraction
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

export function summarize(values: number[]): SizeSummary | null {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const sum = sorted.reduce((total, value) => total + value, 0)
  return {
    count: sorted.length,
    mean: Number((sum / sorted.length).toFixed(2)),
    median: Number(percentile(sorted, 0.5).toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    p10: Number(percentile(sorted, 0.1).toFixed(2)),
    p90: Number(percentile(sorted, 0.9).toFixed(2)),
  }
}

export function buildHistogram(values: number[]): SizeHistogramBucket[] {
  const buckets: SizeHistogramBucket[] = []
  for (let from = 0; from < HISTOGRAM_MAX_MM; from += HISTOGRAM_BUCKET_MM) {
    const to = from + HISTOGRAM_BUCKET_MM
    const count = values.filter(value => value >= from && value < to).length
    if (count > 0) buckets.push({ from_mm: from, to_mm: to, count })
  }
  const overflow = values.filter(value => value >= HISTOGRAM_MAX_MM).length
  if (overflow > 0) {
    buckets.push({ from_mm: HISTOGRAM_MAX_MM, to_mm: HISTOGRAM_MAX_MM + HISTOGRAM_BUCKET_MM, count: overflow })
  }
  return buckets
}

/** Per-fruit size statistics from a pipeline result. Sizes are pooled across
 * frames; the histogram is what makes pooling several runs possible later. */
export function runSizeStatistics(frames: FruitFrameLike[]): RunSizeStatistics | null {
  const fruits = frames.flatMap(frame => frame.fruits ?? [])
  const widths = clean(fruits.map(fruit => fruit.size?.width_mm))
  const lengths = clean(fruits.map(fruit => fruit.size?.length_mm))
  const diameters = clean(fruits.map(fruit => fruit.size?.equivalent_diameter_mm))
  if (diameters.length === 0) return null
  return {
    count: diameters.length,
    diameter_mm: summarize(diameters),
    width_mm: summarize(widths),
    length_mm: summarize(lengths),
    histogram: buildHistogram(diameters),
  }
}

/** Merge stored per-run histograms and recompute percentile estimates. */
export function poolSizeStatistics(runs: Array<{ sizeStatistics: unknown }>): RunSizeStatistics | null {
  const buckets = new Map<number, number>()
  let count = 0
  let weightedDiameterSum = 0
  for (const run of runs) {
    const stats = run.sizeStatistics as RunSizeStatistics | null
    if (!stats || typeof stats !== 'object') continue
    if (Array.isArray(stats.histogram)) {
      for (const bucket of stats.histogram) {
        const from = Math.round(Number(bucket.from_mm))
        const value = Number(bucket.count)
        if (!Number.isFinite(from) || !Number.isFinite(value) || value <= 0) continue
        buckets.set(from, (buckets.get(from) ?? 0) + value)
        count += value
      }
    }
    if (stats.diameter_mm && Number.isFinite(stats.diameter_mm.mean) && stats.count > 0) {
      weightedDiameterSum += stats.diameter_mm.mean * stats.count
    }
  }
  if (count === 0) return null
  const ordered = [...buckets.entries()].sort((a, b) => a[0] - b[0])
  const histogram = ordered.map(([from, bucketCount]) => ({
    from_mm: from,
    to_mm: from + HISTOGRAM_BUCKET_MM,
    count: bucketCount,
  }))
  // Percentiles from bucket midpoints: precise to ±1 mm, enough for a trend.
  const point = (fraction: number) => {
    const target = (count - 1) * fraction
    let cumulative = 0
    for (const bucket of histogram) {
      if (cumulative + bucket.count > target) {
        return bucket.from_mm + HISTOGRAM_BUCKET_MM / 2
      }
      cumulative += bucket.count
    }
    const last = histogram[histogram.length - 1]
    return last.from_mm + HISTOGRAM_BUCKET_MM / 2
  }
  const mean = weightedDiameterSum > 0 ? weightedDiameterSum / count : point(0.5)
  return {
    count,
    diameter_mm: {
      count,
      mean: Number(mean.toFixed(2)),
      median: Number(point(0.5).toFixed(2)),
      min: histogram[0].from_mm,
      max: histogram[histogram.length - 1].to_mm,
      p10: Number(point(0.1).toFixed(2)),
      p90: Number(point(0.9).toFixed(2)),
    },
    width_mm: null,
    length_mm: null,
    histogram,
  }
}
