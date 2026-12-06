import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeDefStore } from '@/stores/nodeDefStore'

function parseSunsetDate(value: string): number | undefined {
  const timestamp = Date.parse(value.slice(0, 10))
  return Number.isNaN(timestamp) ? undefined : timestamp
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
    const sunset = def.sunset_date
      ? parseSunsetDate(def.sunset_date)
      : undefined
    const title = t('nodeSearch.superseded.useInstead', {
      name: replacementName
    })

    let text = t('nodeSearch.superseded.legacy')
    if (sunset !== undefined) {
      const date = new Intl.DateTimeFormat(locale.value, {
        dateStyle: 'medium',
        timeZone: 'UTC'
      }).format(sunset)
      text =
        sunset > Date.now()
          ? t('nodeSearch.superseded.sunsets', { date })
          : t('nodeSearch.superseded.sunsetOn', { date })
    }

    return { text, title, ariaLabel: `${text}. ${title}` }
  })
}
