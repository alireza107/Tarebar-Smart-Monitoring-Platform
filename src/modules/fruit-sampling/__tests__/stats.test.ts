import { describe, expect, it } from 'vitest'
import { buildHistogram, poolSizeStatistics, runSizeStatistics, summarize } from '../stats'

describe('fruit size statistics', () => {
  it('summarizes pooled values with percentiles', () => {
    const result = summarize([10, 20, 30, 40, 50])
    expect(result).toEqual({ count: 5, mean: 30, median: 30, min: 10, max: 50, p10: 14, p90: 46 })
  })

  it('ignores missing and non-positive sizes', () => {
    const result = runSizeStatistics([
      { fruits: [{ size: { width_mm: 50, length_mm: 60, equivalent_diameter_mm: 55 } }] },
      { fruits: [{ size: { width_mm: null, length_mm: null, equivalent_diameter_mm: null } }, { size: null }] },
    ])
    expect(result?.count).toBe(1)
    expect(result?.diameter_mm?.mean).toBe(55)
  })

  it('pools histograms across runs instead of averaging run medians', () => {
    const first = runSizeStatistics([{ fruits: [{ size: { equivalent_diameter_mm: 50 } }, { size: { equivalent_diameter_mm: 52 } }] }])
    const second = runSizeStatistics(Array.from({ length: 8 }, () => ({ fruits: [{ size: { equivalent_diameter_mm: 70 } }] })))
    const pooled = poolSizeStatistics([{ sizeStatistics: first }, { sizeStatistics: second }])
    expect(pooled?.count).toBe(10)
    expect(pooled?.diameter_mm?.median).toBeGreaterThan(55)
    expect(pooled?.diameter_mm?.p90).toBeGreaterThanOrEqual(70)
  })

  it('keeps an overflow bucket for very large fruit', () => {
    const histogram = buildHistogram([10, 230])
    expect(histogram[histogram.length - 1].from_mm).toBe(220)
    expect(histogram[histogram.length - 1].count).toBe(1)
  })
})
