import type { Ref } from 'vue'
import { ref } from 'vue'

const isPopoverOpen = ref(false)

export function useErrorSurveyPopoverState(): {
  isPopoverOpen: Ref<boolean>
  open: () => void
} {
  function open() {
    isPopoverOpen.value = true
  }

  return {
    isPopoverOpen,
    open,
  }
}
