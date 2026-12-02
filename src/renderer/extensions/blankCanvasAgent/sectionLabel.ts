import { computed } from 'vue'

import { usePrototypeStates } from './prototype/prototypeStates'

const SENTENCE_CASE = 'm-0 text-sm font-normal text-muted-foreground'
const UPPERCASE =
  'm-0 text-xs font-normal tracking-wide text-muted-foreground uppercase'

/** Section label style, set by the prototype's Labels option. */
export function useSectionLabelClass() {
  const { labels } = usePrototypeStates()
  return computed(() =>
    labels.value === 'uppercase' ? UPPERCASE : SENTENCE_CASE
  )
}
