import type { AssetLineageResponse } from '@comfyorg/ingest-types'
import type { MaybeRefOrGetter } from 'vue'
import { onScopeDispose, shallowRef, toValue, watch } from 'vue'

import { readAssetLineage } from '@/platform/assets/lineage/assetLineageApi'

type AssetLineageState =
  | { phase: 'hidden' }
  | { phase: 'loading' }
  | { phase: 'limited'; retryAt: number }
  | { phase: 'failed' }
  | { phase: 'ready'; lineage: AssetLineageResponse }

/** Reads the lineage of the asset with this id; nothing is requested while there is none. */
export function useAssetLineage(assetId: MaybeRefOrGetter<string | undefined>) {
  const state = shallowRef<AssetLineageState>({ phase: 'hidden' })
  let request = new AbortController()

  async function load() {
    request.abort()
    request = new AbortController()
    const { signal } = request
    const id = toValue(assetId)
    if (!id) {
      state.value = { phase: 'hidden' }
      return
    }

    state.value = { phase: 'loading' }
    const read = await readAssetLineage(id, signal)
    if (signal.aborted) return
    if (read.status === 'limited') {
      const retryAt = Date.now() + read.retryAfterSeconds * 1000
      state.value = { phase: 'limited', retryAt }
      return
    }
    if (read.status !== 'ok') {
      state.value = { phase: read.status }
      return
    }

    state.value = { phase: 'ready', lineage: read.data }
  }

  watch(() => toValue(assetId), load, { immediate: true })
  onScopeDispose(() => request.abort())

  return { state, reload: load }
}
