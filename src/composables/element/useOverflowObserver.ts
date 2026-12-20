import { useMutationObserver, useResizeObserver } from '@vueuse/core'
import { debounce } from 'es-toolkit/compat'
import { readonly, ref, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

export const useOverflowObserver = (
  element: MaybeRefOrGetter<HTMLElement | null | undefined>,
  options?: {
    debounceTime?: number
    useMutationObserver?: boolean
    useResizeObserver?: boolean
    onCheck?: (isOverflowing: boolean) => void
  },
) => {
  options = {
    debounceTime: 25,
    useMutationObserver: true,
    useResizeObserver: true,
    ...options,
  }

  const isOverflowing = ref(false)
  const disposeFns: (() => void)[] = []
  const disposed = ref(false)

  const checkOverflowFn = () => {
    const resolvedElement = toValue(element)
    isOverflowing.value = resolvedElement
      ? resolvedElement.scrollWidth > resolvedElement.clientWidth
      : false
    options.onCheck?.(isOverflowing.value)
  }

  const checkOverflow = options.debounceTime
    ? debounce(checkOverflowFn, options.debounceTime)
    : checkOverflowFn

  if (options.useMutationObserver) {
    disposeFns.push(
      useMutationObserver(element, checkOverflow, {
        subtree: true,
        childList: true,
      }).stop,
    )
  }
  if (options.useResizeObserver) {
    disposeFns.push(useResizeObserver(element, checkOverflow).stop)
  }

  return {
    isOverflowing: readonly(isOverflowing),
    disposed: readonly(disposed),
    checkOverflow,
    dispose: () => {
      disposed.value = true
      disposeFns.forEach((fn) => fn())
    },
  }
}
