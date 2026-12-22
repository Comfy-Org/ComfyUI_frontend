import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'

/** One run of the current batch, as its row shows it. */
export type RunRow = {
  id: string
  title: string
  subtitle: string
  /** `failed` stays in the list while the rest of the batch keeps running. */
  status: 'running' | 'queued' | 'failed'
  progress: number
  /** Whether this person may stop or remove this run. */
  canCancel: boolean
  /** A limit or a busy machine holds this queued run back. */
  held?: boolean
  /** Set while there are several runs the canvas can show. */
  canvas?: 'shown' | 'available'
}

/** How a batch ended. */
export type BatchOutcome = 'completed' | 'cancelled' | 'failed'

export type RecentResult = {
  id: string
  job: JobListItem
  name: string
  meta: string
  thumbSrc?: string
  isVideo: boolean
}
