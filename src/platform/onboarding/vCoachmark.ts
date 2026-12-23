import type { Directive } from 'vue'

import { registerCoachmark, unregisterCoachmark } from './coachmarkRegistry'
import type { CoachId } from './onboardingTours'

function sync(el: HTMLElement, id: CoachId | undefined | null) {
  const prev = el.dataset.coachId as CoachId | undefined
  if (prev === id) return
  if (prev) {
    unregisterCoachmark(prev, el)
    delete el.dataset.coachId
  }
  if (id) {
    el.dataset.coachId = id
    registerCoachmark(id, el)
  }
}

export const vCoachmark: Directive<HTMLElement, CoachId | undefined | null> = {
  mounted: (el, { value }) => sync(el, value),
  updated: (el, { value }) => sync(el, value),
  unmounted: (el) => sync(el, null),
}
