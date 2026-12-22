import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { LineageGroup, LineageSource } from '@comfyorg/ingest-types'
import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import { useLineageFile } from '@/platform/assets/lineage/useLineageFile'

type Origin = Pick<LineageGroup, 'edit' | 'sources_truncated'> & {
  sources: LineageSource[] | null
}

/** Says which file this one was edited from or has the same content as, and how far to trust an edit. */
export function useLineageOrigin(origin: MaybeRefOrGetter<Origin | undefined>) {
  const { t } = useI18n()
  const { file: source } = useLineageFile(
    () => toValue(origin)?.sources?.at(0)?.asset_id,
  )

  const line = computed(() => {
    const value = toValue(origin)
    if (!value?.sources || source.value.phase !== 'ready') return undefined
    const text = t(
      value.edit ? 'assetLineage.editedFrom' : 'assetLineage.sameContentAs',
      { file: getAssetDisplayName(source.value.asset) },
      { escapeParameter: false },
    )
    const hasMore = value.sources.length > 1 || value.sources_truncated
    return hasMore ? `${text} ${t('assetLineage.andMore')}` : text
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

  return { line, editNote }
}
