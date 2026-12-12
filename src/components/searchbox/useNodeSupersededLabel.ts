import { createSharedComposable, useTimestamp } from '@vueuse/core'
import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeDefStore } from '@/stores/nodeDefStore'

const useSunsetClock = createSharedComposable(() =>
  useTimestamp({ interval: 60_000 })
)

function parseSunsetDate(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const timestamp = Date.parse(value)
  if (Number.isNaN(timestamp)) return undefined
  return new Date(timestamp).toISOString().slice(0, 10) === value
    ? timestamp
    : undefined
}

export function useNodeSupersededLabel(
  nodeDef: MaybeRefOrGetter<ComfyNodeDefImpl>
) {
  const { t, locale } = useI18n()
  const nodeDefStore = useNodeDefStore()
  const now = useSunsetClock()

  return computed(() => {
    const def = toValue(nodeDef)
    if (!def.superseded_by) return undefined

    const replacement: Partial<ComfyNodeDefImpl> =
      nodeDefStore.nodeDefsByName[def.superseded_by] ?? {}
    const replacementName = replacement.display_name ?? def.superseded_by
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
        sunset > now.value
          ? t('nodeSearch.superseded.sunsets', { date })
          : t('nodeSearch.superseded.sunsetOn', { date })
    }

    return { text, title }
  })
}
