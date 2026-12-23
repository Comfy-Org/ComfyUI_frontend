import type { LineageGroup, LineageInput } from '@comfyorg/ingest-types'
import { uniqBy } from 'es-toolkit'
import { computed, onScopeDispose, shallowRef } from 'vue'

import { readLineageSources } from '@/platform/assets/lineage/assetLineageApi'
import {
  copiesIn,
  countRecords,
} from '@/platform/assets/lineage/lineageSources'

const PAGE_SIZE = 10

type MoreCopies =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'failed' }
  | { phase: 'limited'; retryAt: number }

/** Pages through every readable copy that matches one input of the asset. */
export function useLineageCopies(assetId: string, input: LineageInput) {
  const groups = shallowRef<LineageGroup[]>(input.groups)
  const cursor = shallowRef<string>()
  const hasMore = shallowRef(input.truncated && input.slot_ref !== null)
  const isCut = shallowRef(input.truncated)
  const more = shallowRef<MoreCopies>({ phase: 'idle' })
  const request = new AbortController()

  const copies = computed(() =>
    uniqBy(copiesIn(groups.value), (copy) => copy.assetId),
  )
  const total = computed(() => countRecords(groups.value))

  async function loadMore() {
    if (!input.slot_ref || more.value.phase === 'loading') return
    more.value = { phase: 'loading' }
    const after = cursor.value
    const read = await readLineageSources(
      assetId,
      {
        slotRef: input.slot_ref,
        cursor: after,
        limit: after ? PAGE_SIZE : total.value + PAGE_SIZE,
      },
      request.signal,
    )
    if (request.signal.aborted) return
    if (read.status === 'limited') {
      const retryAt = Date.now() + read.retryAfterSeconds * 1000
      more.value = { phase: 'limited', retryAt }
      return
    }
    if (read.status !== 'ok') {
      more.value = { phase: 'failed' }
      return
    }
    const page = read.data
    groups.value = after ? [...groups.value, ...page.groups] : page.groups
    cursor.value = page.next_cursor
    hasMore.value = page.next_cursor !== undefined
    isCut.value = hasMore.value || page.truncated
    more.value = { phase: 'idle' }
  }

  if (copies.value.length === 0 && hasMore.value) void loadMore()
  onScopeDispose(() => request.abort())

  return { copies, total, hasMore, isCut, more, loadMore }
}
