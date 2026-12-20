import { nextTick, ref, watch } from 'vue'

export function useTextareaView(
  readElement: () => HTMLTextAreaElement | undefined,
  readText: () => string,
) {
  const isComposing = ref(false)

  watch(readText, async (text) => {
    const element = readElement()
    if (!element || isComposing.value || text === element.value) return
    const view = {
      start: element.selectionStart,
      end: element.selectionEnd,
      direction: element.selectionDirection,
      scrollTop: element.scrollTop,
      selectedThrough: element.value.slice(0, element.selectionEnd),
    }
    await nextTick()
    const start = Math.min(view.start, text.length)
    const isSelectionIntact = text.startsWith(view.selectedThrough)
    element.setSelectionRange(
      start,
      isSelectionIntact ? view.end : start,
      view.direction,
    )
    element.scrollTop = view.scrollTop
  })

  return { isComposing }
}
