/**
 * Fruit sampling cadence is owned by the video_analytics scheduler (S5).
 *
 * This Next.js process must never run a sampling loop again: an in-process loop
 * cannot lease work across replicas, cannot preempt, and blocks the web runtime
 * for the length of a model call. The backend claims `FruitCameraProfile` rows,
 * enqueues SAM and VLM stages, and posts the final fact back through
 * `/api/internal/fruit-sampling/runs/[id]/finish`.
 *
 * `FRUIT_SAMPLING_SCHEDULER` is intentionally no longer read. If a deployment
 * still sets it, the variable does nothing.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  if (process.env.FRUIT_SAMPLING_SCHEDULER === 'true') {
    const { logger } = await import('@/lib/logger')
    logger.warn(
      'FRUIT_SAMPLING_SCHEDULER is ignored: the video_analytics scheduler owns fruit cadence',
    )
  }
}
