import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

export function useTurnstileGate(enabled: Ref<boolean>) {
  const token = ref('')
  const unavailable = ref(false)

  const waiting = computed(
    () => enabled.value && !token.value && !unavailable.value,
  )

  watch(enabled, () => {
    token.value = ''
    unavailable.value = false
  })

  return { token, unavailable, waiting }
}
