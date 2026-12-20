import { storeToRefs } from 'pinia'
import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useExecutionStore } from '@/stores/executionStore'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

export const useNodeExecutionState = (
  nodeLocatorIdMaybe: MaybeRefOrGetter<NodeLocatorId | undefined>,
) => {
  const locatorId = computed(() => toValue(nodeLocatorIdMaybe) ?? '')
  const { nodeLocationProgressStates, isIdle } =
    storeToRefs(useExecutionStore())

  const progressState = computed(() => {
    const id = locatorId.value
    return id ? nodeLocationProgressStates.value[id] : undefined
  })

  const executing = computed(
    () => !isIdle.value && progressState.value?.state === 'running',
  )

  const progress = computed(() => {
    const state = progressState.value
    return state && state.max > 0 ? state.value / state.max : undefined
  })

  const progressPercentage = computed(() => {
    const prog = progress.value
    return prog !== undefined ? Math.round(prog * 100) : undefined
  })

  const executionState = computed(() => {
    const state = progressState.value
    if (!state) return 'idle'
    return state.state
  })

  return {
    executing,
    progress,
    progressPercentage,
    progressState,
    executionState,
  }
}
