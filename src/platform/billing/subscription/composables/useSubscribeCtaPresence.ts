import { computed, onMounted, onUnmounted, ref } from 'vue'

const mountedPrompts = ref(0)

export function registerSubscribeToRunPrompt() {
  onMounted(() => {
    mountedPrompts.value += 1
  })
  onUnmounted(() => {
    mountedPrompts.value = Math.max(0, mountedPrompts.value - 1)
  })
}

export function useSubscribeToRunPromptPresence() {
  return computed(() => mountedPrompts.value > 0)
}
