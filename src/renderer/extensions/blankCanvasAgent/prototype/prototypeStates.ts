import { ref } from 'vue'

/**
 * DES-1383 PROTOTYPE ONLY. The review state selector shows only with
 * `?blankCanvasStates` in the URL, so real users never see it. Delete this
 * folder before the production PRs.
 */
const PROTOTYPE_STATES_PARAM = 'blankCanvasStates'

/** `real` reads the user's own data; the others swap in sample data. */
type PrototypeUser = 'real' | 'returning' | 'new'

const prototypeUser = ref<PrototypeUser>('real')

function isEnabled(): boolean {
  return new URLSearchParams(window.location.search).has(PROTOTYPE_STATES_PARAM)
}

export function usePrototypeStates() {
  const enabled = isEnabled()
  return { enabled, user: prototypeUser }
}
