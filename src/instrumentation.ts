/**
 * Periodic fruit sampling lives in the Next.js Node process on purpose: it needs
 * Prisma, the auth service-token helper and the recording service, and the
 * database claim (`FOR UPDATE SKIP LOCKED`) already makes extra replicas safe.
 *
 * Set FRUIT_SAMPLING_SCHEDULER=false to disable the in-process loop and drive
 * POST /api/fruit-sampling/tick from an external cron instead.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  if (process.env.FRUIT_SAMPLING_SCHEDULER === 'false') return

  const globalKey = '__tarebarFruitSamplingScheduler'
  const state = globalThis as typeof globalThis & { [globalKey]?: { running: boolean; started: boolean } }
  if (state[globalKey]?.started) return
  state[globalKey] = { running: false, started: true }

  const intervalMs = Math.max(10_000, Number(process.env.FRUIT_SAMPLING_TICK_INTERVAL_MS ?? 15_000))
  const tickLimit = Math.max(1, Number(process.env.FRUIT_SAMPLING_TICK_LIMIT ?? 1))
  const { fruitSamplingService } = await import('@/modules/fruit-sampling/service')
  const { logger } = await import('@/lib/logger')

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
