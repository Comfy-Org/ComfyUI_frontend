import type { WaitReason } from '@/platform/queue/components/capacity/runCapacity'
import { waitReasonKey } from '@/platform/queue/components/capacity/runCapacity'

type Translate = (key: string, named?: Record<string, unknown>) => string

/**
 * Why each waiting run waits, or its place in the queue. Takes the ids from
 * the oldest to the newest.
 */
export function queuedSubtitles(
  waitingIds: string[],
  reasons: ReadonlyMap<string, WaitReason>,
  t: Translate,
): Map<string, string> {
  const planHeldIds = waitingIds.filter((id) => reasons.get(id) === 'plan')

  /** Only plan waits have a place: other limits also hold runs we cannot see. */
  function heldSubtitle(id: string, reason: WaitReason): string {
    const label = t(waitReasonKey(reason))
    if (reason !== 'plan') return label
    const position = planHeldIds.indexOf(id) + 1
    return t('queueStatus.heldPosition', { reason: label, position })
  }

  function subtitle(id: string, index: number): string {
    const reason = reasons.get(id)
    if (reason) return heldSubtitle(id, reason)
    return index === 0
      ? t('queueStatus.nextUp')
      : t('queueStatus.queuedPosition', { position: index + 1 })
  }

  return new Map(waitingIds.map((id, index) => [id, subtitle(id, index)]))
}
