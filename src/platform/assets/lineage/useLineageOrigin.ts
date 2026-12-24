import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { LineageGroup, LineageSource } from '@comfyorg/ingest-types'
import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import { useLineageFile } from '@/platform/assets/lineage/useLineageFile'

type Origin = Pick<LineageGroup, 'edit' | 'sources_truncated'> & {
  sources: LineageSource[] | null
}

/** Names the file this one was edited from or has the same content as, and how far to trust an edit. */
export function useLineageOrigin(origin: MaybeRefOrGetter<Origin | undefined>) {
  const { t } = useI18n()
  const { file: source, reload } = useLineageFile(
    () => toValue(origin)?.sources?.at(0)?.asset_id,
  )

  const isEdit = computed(() => !!toValue(origin)?.edit)

  const hasMore = computed(() => {
    const value = toValue(origin)
    return (value?.sources?.length ?? 0) > 1 || !!value?.sources_truncated
  })

  const line = computed(() => {
    if (source.value.phase !== 'ready') return undefined
    const text = t(
      isEdit.value ? 'assetLineage.editedFrom' : 'assetLineage.sameContentAs',
      { file: getAssetDisplayName(source.value.asset) },
      { escapeParameter: false },
    )
    return hasMore.value ? `${text} ${t('assetLineage.andMore')}` : text
  })

  const editNote = computed(() => {
    const edit = toValue(origin)?.edit
    if (edit?.via === 'edited' && edit.claimed) {
      return t('assetLineage.help.editClaimed')
    }
    return edit?.via === 'stripped'
      ? t('assetLineage.help.editStripped')
      : undefined
  })

  return { source, reload, isEdit, hasMore, line, editNote }
}
