import { flip, offset, shift, size, useFloating } from '@floating-ui/vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import type { Ref } from 'vue'
import { computed, ref, shallowRef, watch } from 'vue'

import type {
  TextCompletionContext,
  TextCompletionProvider,
} from '@/platform/extensions/widgetAugmentation'
import { useTextareaEdit } from '@/renderer/extensions/textEditor/useTextareaEdit'

function completionRange(
  value: string,
  caret: number,
  trigger: TextCompletionProvider['trigger'],
) {
  if (trigger) return referenceCompletionRange(value, caret, trigger)
  const search = (
    value.slice(0, caret).match(/[^,;\n]+$/)?.[0] ?? ''
  ).trimStart()
  return search.length < 2
    ? undefined
    : { search, from: caret - search.length, to: caret }
}

type Trigger = NonNullable<TextCompletionProvider['trigger']>
type ClosedTrigger = Required<Trigger>

function wordCompletionRange(value: string, caret: number, open: string) {
  const before = value.slice(0, caret)
  const from = before.lastIndexOf(open)
  if (from < 0 || /\S/.test(before.charAt(from - 1))) return
  const search = before.slice(from + open.length)
  return /\s/.test(search) ? undefined : { search, from, to: caret }
}

function referenceCompletionRange(
  value: string,
  caret: number,
  trigger: Trigger,
) {
  if (trigger.close === undefined)
    return wordCompletionRange(value, caret, trigger.open)
  const before = value.slice(0, caret)
  const from = before.lastIndexOf(trigger.open)
  if (from < 0) return
  const search = before.slice(from + trigger.open.length)
  if (search.includes(trigger.close) || search.includes('\n')) return
  const after = value.slice(caret)
  const end = after.indexOf(trigger.close)
  const suffix = end < 0 ? '' : after.slice(0, end)
  const to =
    end < 0 || suffix.includes('\n') || suffix.includes(trigger.open)
      ? caret
      : caret + end + trigger.close.length
  return { search, from, to }
}

type TextRange = { from: number; to: number }

function isClosed(trigger: Trigger | undefined): trigger is ClosedTrigger {
  return trigger?.close !== undefined
}

function delimitedTokens(value: string, trigger: ClosedTrigger): TextRange[] {
  const tokens: TextRange[] = []
  let from = value.indexOf(trigger.open)
  while (from >= 0) {
    const close = value.indexOf(trigger.close, from + trigger.open.length)
    if (close < 0) break
    const inner = value.slice(from + trigger.open.length, close)
    const nested = inner.lastIndexOf(trigger.open)
    if (nested >= 0) from += trigger.open.length + nested
    else {
      if (!inner.includes('\n'))
        tokens.push({ from, to: close + trigger.close.length })
      from = value.indexOf(trigger.open, close + trigger.close.length)
    }
  }
  return tokens
}

function expandToTokens(
  tokens: readonly TextRange[],
  start: number,
  end: number,
) {
  const inside = (position: number) =>
    tokens.find(({ from, to }) => position > from && position < to)
  return {
    start: inside(start)?.from ?? start,
    end: inside(end)?.to ?? end,
  }
}

function selectionRange(
  value: string,
  start: number,
  end: number,
  provider: TextCompletionProvider,
) {
  if (start === end) return completionRange(value, start, provider.trigger)
  if (!provider.atomic || !isClosed(provider.trigger)) return undefined
  const token = delimitedTokens(value, provider.trigger).find(
    (candidate) => candidate.from === start && candidate.to === end,
  )
  return token && { search: '', ...token }
}

function caretRectangle(element: HTMLTextAreaElement): DOMRect {
  const mirror = document.createElement('div')
  const style = getComputedStyle(element)
  for (const property of [
    'box-sizing',
    'width',
    'border-width',
    'border-style',
    'padding',
    'font',
    'line-height',
    'letter-spacing',
    'word-spacing',
    'text-indent',
    'text-align',
    'direction',
    'tab-size',
    'word-break',
    'overflow-wrap',
    'scrollbar-gutter',
  ]) {
    mirror.style.setProperty(property, style.getPropertyValue(property))
  }
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    whiteSpace: 'pre-wrap',
    overflow: 'hidden',
    top: '0',
    left: '0',
  })
  mirror.textContent = element.value.slice(0, element.selectionStart)
  const marker = document.createElement('span')
  marker.textContent = element.value.slice(element.selectionStart) || '\u200b'
  mirror.append(marker)
  document.body.append(mirror)
  try {
    const origin = element.getBoundingClientRect()
    const caret =
      marker.getClientRects().item(0) ?? marker.getBoundingClientRect()
    const scaleX = element.offsetWidth ? origin.width / element.offsetWidth : 1
    const scaleY = element.offsetHeight
      ? origin.height / element.offsetHeight
      : 1
    return new DOMRect(
      origin.left + (caret.left - element.scrollLeft) * scaleX,
      origin.top + (caret.top - element.scrollTop) * scaleY,
      0,
      (caret.height || parseFloat(style.lineHeight)) * scaleY,
    )
  } finally {
    mirror.remove()
  }
}

export function useTextareaAutocomplete({
  element,
  floating,
  enabled,
  providers,
  widget,
}: {
  element: () => HTMLTextAreaElement | undefined
  floating: Readonly<Ref<HTMLElement | null>>
  enabled: () => boolean
  providers: () => readonly (TextCompletionProvider & { key: string })[]
  widget: () => TextCompletionContext['widget']
}) {
  const anchor = shallowRef<{
    getBoundingClientRect: () => DOMRect
    contextElement: HTMLElement
  }>()
  const query = shallowRef<{
    value: string
    start: number
    end: number
    matches: {
      key: string
      label: string
      insert: string
      detail?: string
      color?: string
      caret?: number
      selectionEnd?: number
      onAccept?: () => void
      from: number
      to: number
    }[]
  }>()
  const active = ref(0)
  let composing = false
  const edit = useTextareaEdit(element, enabled)
  const matches = computed(() => query.value?.matches ?? [])
  const { floatingStyles, update } = useFloating(anchor, floating, {
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [
      offset(6),
      flip(),
      shift({ padding: 12 }),
      size({
        padding: 12,
        apply({ availableHeight, elements }) {
          elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`
        },
      }),
    ],
  })

  function close() {
    query.value = undefined
  }

  function sync() {
    const input = element()
    const current = edit.snapshot()
    if (!input || !current || document.activeElement !== input) {
      close()
      return
    }
    const { value, start, end } = current
    const context = { value, caret: start, widget: widget() }
    const found = providers()
      .flatMap((provider) => {
        const range = selectionRange(value, start, end, provider)
        if (!range) return []
        const seen = new Set<string>()
        return provider.suggest(range.search, context).flatMap((entry) => {
          const item =
            typeof entry === 'string' ? { label: entry, insert: entry } : entry
          if (seen.has(item.insert)) return []
          seen.add(item.insert)
          return [
            {
              ...item,
              from: range.from,
              to: range.to,
              key: `${provider.key}:${item.insert}`,
            },
          ]
        })
      })
      .slice(0, 8)
    if (!found.length) {
      close()
      return
    }
    const rectangle = caretRectangle(input)
    anchor.value = {
      getBoundingClientRect: () => rectangle,
      contextElement: input,
    }
    query.value = { value, start, end, matches: found }
    const selected = value.slice(start, end)
    active.value = Math.max(
      0,
      found.findIndex(({ insert }) => start !== end && insert === selected),
    )
    update()
  }

  function accept(index: number) {
    const current = query.value
    const match = current?.matches[index]
    if (!current || !match) return
    const result = edit.replace(
      { value: current.value, start: current.start, end: current.end },
      { from: match.from, to: match.to },
      match.insert,
    )
    if (result.ok && match.caret !== undefined) {
      element()?.setSelectionRange(
        match.from + match.caret,
        match.from + Math.max(match.caret, match.selectionEnd ?? match.caret),
      )
    }
    if (result.ok) match.onAccept?.()
    close()
  }

  function atomicTokens(value: string) {
    return providers().flatMap(({ atomic, trigger }) =>
      atomic && isClosed(trigger) ? delimitedTokens(value, trigger) : [],
    )
  }

  function snapSelection() {
    const input = element()
    const current = edit.snapshot()
    if (!input || !current) return
    const { start, end } = expandToTokens(
      atomicTokens(current.value),
      current.start,
      current.end,
    )
    if (start !== current.start || end !== current.end)
      input.setSelectionRange(start, end)
  }

  function deleteAdjacentToken(event: KeyboardEvent) {
    if (event.key !== 'Backspace' && event.key !== 'Delete') return
    const current = edit.snapshot()
    if (!current || current.start !== current.end) return
    const token = atomicTokens(current.value).find(({ from, to }) =>
      event.key === 'Backspace' ? to === current.start : from === current.start,
    )
    if (!token) return
    event.preventDefault()
    edit.replace(current, token, '')
  }

  function navigate(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') close()
    else if (event.key === 'Enter') accept(active.value)
    else {
      active.value =
        (active.value +
          (event.key === 'ArrowDown' ? 1 : -1) +
          matches.value.length) %
        matches.value.length
    }
  }

  useEventListener(element, 'input', sync)
  useEventListener(element, 'click', () => {
    snapSelection()
    sync()
  })
  useEventListener(element, 'select', () => {
    const input = element()
    if (
      query.value &&
      (input?.selectionStart !== query.value.start ||
        input.selectionEnd !== query.value.end)
    )
      close()
  })
  useEventListener(element, 'keyup', (event) => {
    const vertical = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']
    if (vertical.includes(event.key) && query.value) return
    if (
      [...vertical, 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(
        event.key,
      )
    ) {
      snapSelection()
      sync()
    }
  })
  useEventListener(element, 'scroll', close)
  useEventListener(element, 'blur', close)
  useEventListener(
    document,
    'wheel',
    (event) => {
      if (floating.value && event.composedPath().includes(floating.value))
        return
      close()
    },
    { capture: true, passive: true },
  )
  useResizeObserver(element, close)
  useEventListener(window, 'resize', close)
  useEventListener(element, 'compositionstart', () => {
    composing = true
    close()
  })
  useEventListener(element, 'compositionend', () => {
    composing = false
    sync()
  })
  useEventListener(
    element,
    'keydown',
    (event) => {
      if (event.isComposing || event.keyCode === 229 || composing) return
      if (
        !query.value ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return
      navigate(event)
    },
    { capture: true },
  )
  useEventListener(element, 'keydown', deleteAdjacentToken)
  watch(enabled, close)

  return { matches, active, floatingStyles, accept, close, sync }
}
