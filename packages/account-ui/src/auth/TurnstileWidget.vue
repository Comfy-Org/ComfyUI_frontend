<template>
  <div class="flex flex-col gap-2">
    <div ref="containerRef"></div>
    <small
      v-if="errorMessage"
      role="alert"
      aria-live="assertive"
      :class="errorClass"
      >{{ errorMessage }}</small
    >
  </div>
</template>

<script setup lang="ts">
import { useTimeoutFn } from '@vueuse/core'
import { onBeforeUnmount, onMounted, ref } from 'vue'

import type { TurnstileApi } from '@comfyorg/account-core/turnstileScript'
import { loadTurnstile } from '@comfyorg/account-core/turnstileScript'

const {
  siteKey,
  theme = 'auto',
  expiredMessage,
  failedMessage,
  errorClass,
  loader = loadTurnstile,
} = defineProps<{
  siteKey: string
  theme?: 'light' | 'dark' | 'auto'
  expiredMessage: string
  failedMessage: string
  errorClass?: string
  loader?: () => Promise<TurnstileApi>
}>()

const token = defineModel<string>('token', { default: '' })
const unavailable = defineModel<boolean>('unavailable', { default: false })

const containerRef = ref<HTMLDivElement>()
const errorMessage = ref('')
let widgetId: string | undefined
let turnstile: TurnstileApi | undefined

const TURNSTILE_LOAD_TIMEOUT_MS = 9_000
const { start: armTimeout, stop: clearLoadTimeout } = useTimeoutFn(
  () => {
    unavailable.value = true
  },
  TURNSTILE_LOAD_TIMEOUT_MS,
  { immediate: false },
)

const clearToken = () => {
  token.value = ''
}

const reset = () => {
  clearToken()
  errorMessage.value = ''
  if (widgetId && turnstile) {
    turnstile.reset(widgetId)
    unavailable.value = false
    armTimeout()
  }
}

defineExpose({ reset })

onMounted(async () => {
  armTimeout()

  try {
    turnstile = await loader()
    if (!containerRef.value) return

    widgetId = turnstile.render(containerRef.value, {
      sitekey: siteKey,
      theme,
      callback: (newToken: string) => {
        clearLoadTimeout()
        errorMessage.value = ''
        unavailable.value = false
        token.value = newToken
      },
      'expired-callback': () => {
        clearToken()
        errorMessage.value = expiredMessage
        if (widgetId && turnstile) {
          turnstile.reset(widgetId)
          armTimeout()
        }
      },
      'error-callback': () => {
        clearToken()
        clearLoadTimeout()
        console.warn('Turnstile challenge failed')
        errorMessage.value = failedMessage
        unavailable.value = true
        if (widgetId && turnstile) turnstile.reset(widgetId)
      },
    })
  } catch (error) {
    clearLoadTimeout()
    console.warn('Turnstile failed to load', error)
    errorMessage.value = failedMessage
    unavailable.value = true
  }
})

onBeforeUnmount(() => {
  if (widgetId && turnstile) {
    turnstile.remove(widgetId)
  }
})
</script>
