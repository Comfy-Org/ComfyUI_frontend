import { ref } from 'vue'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'

export function useBriefCopy() {
  const { copyToClipboard } = useCopyToClipboard()
  const isCopying = ref(false)
  const copied = ref(false)

  async function copyWith(write: () => Promise<boolean>) {
    if (isCopying.value) return
    isCopying.value = true
    copied.value = false
    try {
      copied.value = await write()
    } finally {
      isCopying.value = false
    }
  }

  function copy(brief: string) {
    return copyWith(() => copyToClipboard(brief, { toastOnSuccess: false }))
  }

  return { isCopying, copied, copy, copyWith }
}
