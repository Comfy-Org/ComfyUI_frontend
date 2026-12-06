import { onBeforeUnmount, ref } from 'vue'
import type { Ref } from 'vue'

import { queryEcsCompletions } from '@/platform/extApiEcs/registryAccess'
import { getEcsExtensionRuntime } from '@/platform/extApiEcs/runtime'
import type {
  CompletionItem,
  NodeId as EcsNodeId
} from '@/platform/extApiEcs/types'

const DEFAULT_TRIGGERS = ['<lora:', ', ', '@', '/'] as const

function detectEcsCompletionTrigger(
  text: string,
  cursor: number
): string | undefined {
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
  const trailingWord = /[a-zA-Z0-9_-]{2,}$/.exec(before)
  return trailingWord ? '' : undefined
}

/** Computes the spliced string and next caret offset when accepting a completion item. */
export function applyEcsCompletionItem(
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
  const triggerIndex = trigger ? before.lastIndexOf(trigger) : -1
  const wordMatch = trigger === '' ? /[a-zA-Z0-9_-]+$/.exec(before) : null
  const start =
    triggerIndex !== -1 ? triggerIndex : wordMatch ? wordMatch.index : cursor
  const nextText = text.slice(0, start) + item.insertText + text.slice(cursor)
  return {
    nextText,
    nextCursor: start + item.insertText.length
  }
}

export function useExtEcsCompletionPopover(options: {
  readonly getNodeId?: () => string | number | undefined
  readonly getNodeType: () => string
  readonly getWidgetName?: () => string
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
    const hasProviders =
      getEcsExtensionRuntime().registries.getDiagnostics().counts.completions >
      0
    if (options.isReadOnly() || !hasProviders) {
      close()
      return
    }
    const text = options.getText()
    const trigger = detectEcsCompletionTrigger(text, cursor)
    if (trigger === undefined) {
      close()
      return
    }

    inFlight?.abort()
    const controller = new AbortController()
    inFlight = controller
    currentTrigger = trigger
    currentCursor = cursor

    const rawNodeId = options.getNodeId?.()
    const results = await queryEcsCompletions(
      {
        text,
        cursor,
        trigger,
        nodeId:
          rawNodeId !== undefined
            ? (String(rawNodeId) as EcsNodeId)
            : undefined,
        nodeType: options.getNodeType(),
        widgetName: options.getWidgetName?.()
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
    const { nextText, nextCursor } = applyEcsCompletionItem(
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
