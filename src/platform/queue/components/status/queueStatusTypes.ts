import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'

/** One run of the current batch, as its row shows it. */
export type RunRow = {
  id: string
  title: string
  subtitle: string
  /** The subtitle for another place in the queue, from 0, while runs are dragged. */
  subtitleAt?: (index: number) => string
  /** Tells runs of the same workflow apart, in the order they were added. */
  runNumber?: number
  /**
   * `failed` stays in the list while the rest of the batch keeps running.
   * `notPutBack` was running both times ComfyUI closed, so it left the queue.
   */
  status: 'running' | 'queued' | 'failed' | 'notPutBack'
  progress: number
  /** A limit or a busy machine holds this queued run back. */
  held?: boolean
}

/** What the backend lets the user do with the waiting runs. */
export type QueueManagement = {
  canReorder: boolean
  canPause: boolean
  paused: boolean
  /** Runs added since the queue was paused. A new one opens the card to say so. */
  addedWhilePaused?: number
  /** The queue came back paused after a restart, or waits for a yes first. */
  recovery?:
    | { kind: 'restored'; count: number }
    | { kind: 'offered'; count: number }
  /** Open design choice: a grip, or the position that turns into one. */
  handle?: 'grip' | 'number'
  /** Open design choice: how a run that was not put back is told. */
  notPutBackAs?: 'row' | 'note'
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
