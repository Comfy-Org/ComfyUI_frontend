import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { MaybeRefOrGetter } from 'vue'
import { onScopeDispose, shallowRef, toValue, watch } from 'vue'

import { readLineageFile } from '@/platform/assets/lineage/assetLineageApi'

type LineageFileState =
  | { phase: 'loading' }
  | { phase: 'ready'; asset: AssetItem }
  | { phase: 'unavailable' }
  | { phase: 'failed' }

/** Reads a file that lineage names only by id. */
export function useLineageFile(assetId: MaybeRefOrGetter<string | undefined>) {
  const file = shallowRef<LineageFileState>({ phase: 'loading' })
  let request = new AbortController()

  async function load() {
    request.abort()
    request = new AbortController()
    const { signal } = request
    file.value = { phase: 'loading' }
    const id = toValue(assetId)
    if (!id) return
    const read = await readLineageFile(id, signal)
    if (signal.aborted) return
    if (read.status === 'ok') {
      file.value = { phase: 'ready', asset: read.data }
      return
    }
    file.value = {
      phase: read.status === 'hidden' ? 'unavailable' : 'failed',
    }
  }

  watch(() => toValue(assetId), load, { immediate: true })
  onScopeDispose(() => request.abort())

  return { file, reload: load }
}
