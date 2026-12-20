import { whenever } from '@vueuse/core'
import type { MaybeRefOrGetter, Ref } from 'vue'
import { computed, ref, toValue } from 'vue'

import { createScriptLoader } from '@comfyorg/shared-frontend-utils/loadExternalScript'

const TYPEFORM_SRC = 'https://embed.typeform.com/next/embed.js'
const VALID_ID_PATTERN = /^[A-Za-z0-9]+$/

declare global {
  interface Window {
    tf?: { load?: () => void }
  }
}

type TypeformGlobal = NonNullable<Window['tf']>

export function isTypeformIdValid(id: string | undefined | null): boolean {
  return !!id && VALID_ID_PATTERN.test(id)
}

const loadTypeformScript = createScriptLoader(TYPEFORM_SRC, () =>
  typeof window.tf?.load === 'function' ? window.tf : null,
)

function ensureScriptLoaded(): Promise<TypeformGlobal> {
  return loadTypeformScript()
}

export function useTypeformEmbed(
  typeformRef: Ref<HTMLElement | null>,
  typeformIdInput: MaybeRefOrGetter<string | undefined>,
) {
  const typeformError = ref(false)

  const isValidTypeformId = computed(() =>
    isTypeformIdValid(toValue(typeformIdInput)),
  )

  whenever(typeformRef, async () => {
    try {
      await ensureScriptLoaded()
      const tf = window.tf
      if (typeof tf?.load !== 'function') {
        console.error('Typeform API unavailable after script load')
        typeformError.value = true
        return
      }
      tf.load()
    } catch (err) {
      console.error('[useTypeformEmbed]', err)
      typeformError.value = true
    }
  })

  return {
    typeformError,
    isValidTypeformId,
  }
}
