import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

export const PROJECT_OUTPUTS_REFRESH_MS = 15_000

/**
 * Reloads the newest outputs while `active` holds and the page is visible.
 * Execution events reach only the person who ran the job, so this is how
 * other members of a project see each other's new outputs.
 */
export function useProjectOutputsRefresh(
  active: MaybeRefOrGetter<boolean>,
  loadNew: () => unknown
) {
  const visibility = useDocumentVisibility()
  const timer = useIntervalFn(
    () => void loadNew(),
    PROJECT_OUTPUTS_REFRESH_MS,
    {
      immediate: false
    }
  )
  watch(
    () => toValue(active) && visibility.value === 'visible',
    (running) => (running ? timer.resume() : timer.pause()),
    { immediate: true }
  )
  watch(visibility, (now) => {
    if (now === 'visible' && toValue(active)) void loadNew()
  })
}
