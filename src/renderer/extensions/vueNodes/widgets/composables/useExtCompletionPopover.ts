import { onBeforeUnmount, ref } from 'vue'
import type { Ref } from 'vue'

import {
  hasExtCompletionProviders,
  queryExtCompletions
} from '@/platform/extApi/registryAccess'
import type { CompletionItem } from '@/platform/extApi/types'

const DEFAULT_TRIGGERS = ['<lora:', ', ', '@', '/'] as const

function detectTrigger(text: string, cursor: number): string | undefined {
  const before = text.slice(0, cursor)
  for (const trigger of DEFAULT_TRIGGERS) {
    if (before.endsWith(trigger)) return trigger
  }
  const tokenStart = Math.max(
    before.lastIndexOf('<lora:'),
    before.lastIndexOf(', '),
    before.lastIndexOf('@')
  )
  if (tokenStart !== -1 && cursor - tokenStart <= 48) {
    const slice = before.slice(tokenStart)
    if (slice.startsWith('<lora:')) return '<lora:'
    if (slice.startsWith(', ')) return ', '
    if (slice.startsWith('@')) return '@'
  }
  return undefined
}

/** Computes the spliced string and new caret offset when accepting a completion item. */
export function applyCompletionItem(
  text: string,
  cursor: number,
  trigger: string,
  item: CompletionItem
): { readonly nextText: string; readonly nextCursor: number } {
  if (item.replaceRange) {
    const [start, end] = item.replaceRange
    const clampedStart = Math.max(0, Math.min(start, text.length))
    const clampedEnd = Math.max(clampedStart, Math.min(end, text.length))
    const nextText =
      text.slice(0, clampedStart) + item.insertText + text.slice(clampedEnd)
    return {
      nextText,
      nextCursor: clampedStart + item.insertText.length
    }
  }

  const before = text.slice(0, cursor)
  const triggerIndex = before.lastIndexOf(trigger)
  const start = triggerIndex === -1 ? cursor : triggerIndex
  const nextText = text.slice(0, start) + item.insertText + text.slice(cursor)
  return {
    nextText,
    nextCursor: start + item.insertText.length
  }
}

export function useExtCompletionPopover(options: {
  readonly getNodeType: () => string
  readonly getText: () => string
  readonly isReadOnly: () => boolean
  readonly onApply: (nextText: string, nextCursor: number) => void
}) {
  const items: Ref<readonly CompletionItem[]> = ref([])
  const activeIndex = ref(0)
  const isOpen = ref(false)
  let currentTrigger = ''
  let currentCursor = 0
  let inFlight: AbortController | null = null

  function close(): void {
    inFlight?.abort()
    inFlight = null
    isOpen.value = false
    items.value = []
    activeIndex.value = 0
  }

  async function refresh(cursor: number): Promise<void> {
    if (options.isReadOnly() || !hasExtCompletionProviders()) {
      close()
      return
    }
    const text = options.getText()
    const trigger = detectTrigger(text, cursor)
    if (!trigger) {
      close()
      return
    }

    inFlight?.abort()
    const controller = new AbortController()
    inFlight = controller
    currentTrigger = trigger
    currentCursor = cursor

    const results = await queryExtCompletions(
      {
        text,
        cursor,
        trigger,
        nodeType: options.getNodeType()
      },
      { inputType: 'STRING', signal: controller.signal }
    )

    if (controller.signal.aborted) return
    items.value = results
    activeIndex.value = 0
    isOpen.value = results.length > 0
  }

  function accept(index = activeIndex.value): boolean {
    const item = items.value.at(index)
    if (!item) return false
    const { nextText, nextCursor } = applyCompletionItem(
      options.getText(),
      currentCursor,
      currentTrigger,
      item
    )
    close()
    options.onApply(nextText, nextCursor)
    return true
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!isOpen.value || items.value.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      activeIndex.value = (activeIndex.value + 1) % items.value.length
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      activeIndex.value =
        (activeIndex.value - 1 + items.value.length) % items.value.length
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      accept()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  onBeforeUnmount(close)

  return {
    items,
    activeIndex,
    isOpen,
    refresh,
    accept,
    close,
    onKeydown
  }
}
