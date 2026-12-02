import { ref } from 'vue'

const PROTOTYPE_STATES_PARAM = 'blankCanvasStates'

type PrototypeUser = 'real' | 'returning' | 'new'

type PrototypeMatching = 'strict' | 'weak'

const prototypeUser = ref<PrototypeUser>('real')
const prototypeMatching = ref<PrototypeMatching>('strict')

function isEnabled(): boolean {
  return new URLSearchParams(window.location.search).has(PROTOTYPE_STATES_PARAM)
}

export function usePrototypeStates() {
  const enabled = isEnabled()
  return { enabled, user: prototypeUser, matching: prototypeMatching }
}
