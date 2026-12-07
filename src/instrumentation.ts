/**
 * Fruit sampling used to be scheduled from this Next.js process by default.
 * It is not the scheduler of record any more (S3): the central scheduler in
 * video_analytics owns cadence, jitter, leases, and max in-flight.
 *
 * This file is now a legacy compatibility shim, off unless explicitly enabled:
 *
 *   FRUIT_SAMPLING_SCHEDULER=true            -> legacy in-process loop
 *   FRUIT_SAMPLING_SCHEDULER=false (default) -> no loop; an external driver
 *                                               calls POST /api/fruit-sampling/tick
 *
 * FRUIT_SAMPLING_TICK_LIMIT controls how many due cameras one tick claims. The
 * old default of 1 cannot drain a fleet, so the default is now the batch size
 * of the executor, still bounded by the database claim (`FOR UPDATE SKIP
 * LOCKED`) and by the per-camera "already running" guard.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  if (process.env.FRUIT_SAMPLING_SCHEDULER !== 'true') return

  const globalKey = '__tarebarFruitSamplingScheduler'
  const state = globalThis as typeof globalThis & { [globalKey]?: { running: boolean; started: boolean } }
  if (state[globalKey]?.started) return
  state[globalKey] = { running: false, started: true }

  const intervalMs = Math.max(10_000, Number(process.env.FRUIT_SAMPLING_TICK_INTERVAL_MS ?? 15_000))
  const tickLimit = Math.max(1, Number(process.env.FRUIT_SAMPLING_TICK_LIMIT ?? 10))
  const { fruitSamplingService } = await import('@/modules/fruit-sampling/service')
  const { logger } = await import('@/lib/logger')

  logger.warn(
    { tickLimit, intervalMs },
    'legacy in-process fruit sampling loop enabled; the central scheduler is the target path',
  )

  const loop = async () => {
    if (state[globalKey]?.running) return
    state[globalKey] = { running: true, started: true }
    try {
      await fruitSamplingService.tick(tickLimit)
    } catch (error) {
      logger.error({ err: error }, 'fruit sampling scheduler loop failed')
    } finally {
      state[globalKey] = { running: false, started: true }
      setTimeout(loop, intervalMs)
    }
  }

  setTimeout(loop, 10_000)
}
