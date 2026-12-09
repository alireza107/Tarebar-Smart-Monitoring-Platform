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

  // MediaMTX keeps Control API path changes in memory only. Re-apply managed
  // camera paths after every app start, with retries because MediaMTX may still
  // be starting. Set CAMERA_PATH_SYNC_ON_STARTUP=false to disable.
  if (process.env.CAMERA_PATH_SYNC_ON_STARTUP !== 'false') {
    void syncCameraPathsOnStartup()
  }
}

async function syncCameraPathsOnStartup(): Promise<void> {
  const { cameraService } = await import('@/modules/camera/service')
  const { logger } = await import('@/lib/logger')

  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      const result = await cameraService.syncManagedPaths()
      logger.info(
        { total: result.total, synced: result.synced, failed: result.failed },
        'synced managed camera paths to MediaMTX',
      )
      return
    } catch (error) {
      if (attempt === 6) {
        logger.warn({ err: error }, 'could not sync managed camera paths to MediaMTX')
        return
      }
      await new Promise(resolve => setTimeout(resolve, attempt * 5_000))
    }
  }
}
