import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import {
  AUTH_INIT_TIMEOUT_MS,
  FETCH_RESPONSE_HEADERS_TIMEOUT_MS,
} from '@comfyorg/api-client/apiTimeouts'

const REMINT_BUDGET_MS = 30_000

const SEND_PRELUDE_BUDGET_MS = 30_000

export const MAX_HOLD_MS =
  AUTH_INIT_TIMEOUT_MS +
  2 * FETCH_RESPONSE_HEADERS_TIMEOUT_MS +
  REMINT_BUDGET_MS +
  SEND_PRELUDE_BUDGET_MS

export const useAgentSendGateStore = defineStore('agentSendGate', () => {
  const inFlight = ref(0)

  function begin(): () => void {
    inFlight.value += 1
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      clearTimeout(backstop)
      inFlight.value = Math.max(0, inFlight.value - 1)
    }
    const backstop = setTimeout(release, MAX_HOLD_MS)
    return release
  }

  return { isSending: computed(() => inFlight.value > 0), begin }
})
