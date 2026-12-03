import { ref } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'

const PROTOTYPE_STATES_PARAM = 'blankCanvasStates'

type PrototypeUser = 'real' | 'returning' | 'new'

type PrototypeExit = 'animated' | 'instant'
type PrototypeCards = 'compact' | 'large'
type PrototypeOpenFile = 'card' | 'button'
type PrototypeLabels = 'sentence' | 'uppercase'
type PrototypeThumbnailEdge = 'outline' | 'none'
type PrototypeVersion = 'a' | 'b'
type PrototypeActions = 'startList' | 'chips'
type PrototypeEmptyRow = 'above' | 'below'
type PrototypeEmptyWorkflow = 'section' | 'row'
type PrototypeRowStates = 'tint' | 'muted'

const prototypeUser = ref<PrototypeUser>('real')
const prototypeExit = ref<PrototypeExit>('animated')
const prototypeCards = ref<PrototypeCards>('large')
const prototypeOpenFile = ref<PrototypeOpenFile>('button')
const prototypeLabels = ref<PrototypeLabels>('sentence')
const prototypeThumbnailEdge = ref<PrototypeThumbnailEdge>('outline')
const prototypeVersion = ref<PrototypeVersion>('b')
const prototypeActions = ref<PrototypeActions>('chips')
const prototypeEmptyRow = ref<PrototypeEmptyRow>('below')
const prototypeEmptyWorkflow = ref<PrototypeEmptyWorkflow>('section')
const prototypeRowStates = ref<PrototypeRowStates>('tint')

// The app swaps the address for a workflow hash after loading, so the flag
// is remembered in safeLocalStorage. ?blankCanvasStates=off turns it off again.
function isEnabled(): boolean {
  const param = new URLSearchParams(window.location.search).get(
    PROTOTYPE_STATES_PARAM
  )
  if (param === 'off') safeLocalStorage.removeItem(PROTOTYPE_STATES_PARAM)
  else if (param !== null)
    safeLocalStorage.setItem(PROTOTYPE_STATES_PARAM, 'on')
  return safeLocalStorage.getItem(PROTOTYPE_STATES_PARAM) === 'on'
}

export function usePrototypeStates() {
  const enabled = isEnabled()
  return {
    enabled,
    user: prototypeUser,
    exit: prototypeExit,
    cards: prototypeCards,
    openFile: prototypeOpenFile,
    labels: prototypeLabels,
    thumbnailEdge: prototypeThumbnailEdge,
    version: prototypeVersion,
    actions: prototypeActions,
    emptyRow: prototypeEmptyRow,
    emptyWorkflow: prototypeEmptyWorkflow,
    rowStates: prototypeRowStates
  }
}
