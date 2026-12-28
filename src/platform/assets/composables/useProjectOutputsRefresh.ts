import { encodeParams } from '@comfyorg/assets-core/query'
import { assetResponseSchema } from '@comfyorg/assets-core/schema'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { withoutImageCompareCopies } from '@/platform/assets/stores/assetsStore'
import { api } from '@/scripts/api'
import type { PagedList } from '@/utils/pagedList'

export const PROJECT_OUTPUTS_REFRESH_MS = 15_000

const NEWEST_OUTPUT_QUERY = encodeParams({
  include_public: false,
  include_total: false,
  limit: 10,
  sort: 'created_at',
  tags_any: ['output', 'temp'],
  tags_none: ['missing'],
})

/**
 * Picks up outputs other project members add, while `active` holds and the
 * page is visible: execution events reach only the person who ran the job.
 * Each tick asks for the newest few outputs and touches `outputs` only when
 * the newest one the list would show is not listed yet, so a quiet project
 * costs one small request.
 */
export function useProjectOutputsRefresh(
  active: MaybeRefOrGetter<boolean>,
  outputs: () => PagedList<AssetItem>,
) {
  let checking = false

  function reportFailure(cause: unknown) {
    reportError(cause, {
      errorType: 'failure_refreshing_project_outputs',
      surface: 'assets',
      level: 'warning',
      sentryMode: 'once_per_page',
    })
  }

  async function check() {
    if (checking) return
    checking = true
    try {
      const resp = await api.fetchApi(`/assets?${NEWEST_OUTPUT_QUERY}`)
      if (!resp.ok) {
        reportFailure(
          new Error(`newest outputs request failed: ${resp.status}`),
        )
        return
      }
      const parsed = assetResponseSchema.safeParse(await resp.json())
      if (!parsed.success) {
        reportFailure(parsed.error)
        return
      }
      const newest = withoutImageCompareCopies(parsed.data.assets).at(0)
      if (!newest) return
      const list = outputs()
      const listed = toValue(list.items)
      if (listed.some(({ id }) => id === newest.id)) return
      if (listed.length === 0) await list.invalidate()
      else await list.loadNew()
    } catch (error) {
      reportFailure(error)
    } finally {
      checking = false
    }
  }

  const visibility = useDocumentVisibility()
  const timer = useIntervalFn(() => void check(), PROJECT_OUTPUTS_REFRESH_MS, {
    immediate: false,
  })
  watch(
    () => toValue(active) && visibility.value === 'visible',
    (running) => (running ? timer.resume() : timer.pause()),
    { immediate: true },
  )
  watch(visibility, (now) => {
    if (now === 'visible' && toValue(active)) void check()
  })
}
