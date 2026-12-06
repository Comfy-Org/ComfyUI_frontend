import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeDefStore } from '@/stores/nodeDefStore'

function formatSunsetDate(value: string, locale: string): string | undefined {
  const timestamp = Date.parse(value)
  if (Number.isNaN(timestamp)) return undefined
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC'
  }).format(timestamp)
}

export function useNodeSupersededLabel(
  nodeDef: MaybeRefOrGetter<ComfyNodeDefImpl>
) {
  const { t, locale } = useI18n()
  const nodeDefStore = useNodeDefStore()

  return computed(() => {
    const def = toValue(nodeDef)
    if (!def.superseded_by) return undefined

    const { nodeDefsByName } = nodeDefStore
    const replacementName = Object.hasOwn(nodeDefsByName, def.superseded_by)
      ? nodeDefsByName[def.superseded_by].display_name
      : def.superseded_by
    const sunsetDate = def.sunset_date
      ? formatSunsetDate(def.sunset_date, locale.value)
      : undefined

    return {
      text: sunsetDate
        ? t('nodeSearch.superseded.sunsets', { date: sunsetDate })
        : t('nodeSearch.superseded.legacy'),
      title: t('nodeSearch.superseded.useInstead', { name: replacementName })
    }
  })
}
