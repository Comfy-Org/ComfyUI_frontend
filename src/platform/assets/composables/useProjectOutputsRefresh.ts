import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { assetResponseSchema } from '@comfyorg/assets-core/schema'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { encodeParams } from '@comfyorg/assets-core/query'
import { api } from '@/scripts/api'
import type { PagedList } from '@/utils/pagedList'

export const PROJECT_OUTPUTS_REFRESH_MS = 15_000

const NEWEST_OUTPUT_QUERY = encodeParams({
  include_public: false,
  include_total: false,
  limit: 1,
  sort: 'created_at',
  tags_any: ['output', 'temp'],
  tags_none: ['missing']
})

/**
 * Picks up outputs other project members add, while `active` holds and the
 * page is visible: execution events reach only the person who ran the job.
 * Each tick asks for the newest output alone and touches `outputs` only when
 * that output is not listed yet, so a quiet project costs one small request.
 */
export function useProjectOutputsRefresh(
  active: MaybeRefOrGetter<boolean>,
  outputs: () => PagedList<AssetItem>
) {
  let checking = false

  async function check() {
    if (checking) return
    checking = true
    try {
      const resp = await api.fetchApi(`/assets?${NEWEST_OUTPUT_QUERY}`)
      if (!resp.ok) return
      const parsed = assetResponseSchema.safeParse(await resp.json())
      const newest = parsed.success ? parsed.data.assets[0] : undefined
      if (!newest) return
      const list = outputs()
      const listed = toValue(list.items)
      if (listed.some(({ id }) => id === newest.id)) return
      // An empty list has no known id for loadNew to stop at.
      await (listed.length === 0 ? list.invalidate() : list.loadNew())
    } catch (error) {
      console.warn('Failed to refresh project outputs', error)
    } finally {
      checking = false
    }
  }

  const visibility = useDocumentVisibility()
  const timer = useIntervalFn(() => void check(), PROJECT_OUTPUTS_REFRESH_MS, {
    immediate: false
  })
  watch(
    () => toValue(active) && visibility.value === 'visible',
    (running) => (running ? timer.resume() : timer.pause()),
    { immediate: true }
  )
  watch(visibility, (now) => {
    if (now === 'visible' && toValue(active)) void check()
  })
}
