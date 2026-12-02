import { ref } from 'vue'

const PROTOTYPE_STATES_PARAM = 'blankCanvasStates'

type PrototypeUser = 'real' | 'returning' | 'new'

type PrototypeExit = 'animated' | 'instant'
type PrototypeCards = 'compact' | 'large'
type PrototypeOpenFile = 'card' | 'button'

const prototypeUser = ref<PrototypeUser>('real')
const prototypeExit = ref<PrototypeExit>('animated')
const prototypeCards = ref<PrototypeCards>('compact')
const prototypeOpenFile = ref<PrototypeOpenFile>('button')

function isEnabled(): boolean {
  return new URLSearchParams(window.location.search).has(PROTOTYPE_STATES_PARAM)
}

export function usePrototypeStates() {
  const enabled = isEnabled()
  return {
    enabled,
    user: prototypeUser,
    exit: prototypeExit,
    cards: prototypeCards,
    openFile: prototypeOpenFile
  }
}
