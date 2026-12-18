import { describe, expect, it, vi } from 'vitest'

import type {
  DocumentUid,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetBinding,
  WidgetId
} from '@/platform/extApi/types'
import { followBinding } from '@/platform/extApi/simulacra/simulacrumWidgets'

const THEME: ThemeTokens = {
  surface: '#111',
  surfaceHover: '#222',
  border: '#333',
  text: '#eee',
  textMuted: '#999',
  accent: '#0af'
}

function listeningBinding() {
  const valueListeners = new Set<(next: JsonValue | undefined) => void>()
  const themeListeners = new Set<(theme: ThemeTokens) => void>()
  const binding: WidgetBinding = {
    documentUid: 'doc' as DocumentUid,
    nodeId: '1' as NodeId,
    widgetId: 'w-1' as WidgetId,
    name: 'widget',
    options: {},
    theme: THEME,
    getValue: () => undefined,
    setValue: () => true,
    onChange: (listener) => {
      valueListeners.add(listener)
      return () => valueListeners.delete(listener)
    },
    onThemeChange: (listener) => {
      themeListeners.add(listener)
      return () => themeListeners.delete(listener)
    }
  }
  return { binding, valueListeners, themeListeners }
}

describe('followBinding', () => {
  it('forwards value and theme changes until the signal aborts, then removes the root', () => {
    const { binding, valueListeners, themeListeners } = listeningBinding()
    const controller = new AbortController()
    const parent = document.createElement('div')
    const root = parent.appendChild(document.createElement('div'))
    const onValue = vi.fn()
    const onTheme = vi.fn()

    followBinding(binding, controller.signal, root, onValue, onTheme)
    valueListeners.forEach((listener) => listener('next'))
    themeListeners.forEach((listener) => listener(THEME))

    expect(onValue).toHaveBeenCalledExactlyOnceWith('next')
    expect(onTheme).toHaveBeenCalledExactlyOnceWith(THEME)

    controller.abort()

    expect(valueListeners.size).toBe(0)
    expect(themeListeners.size).toBe(0)
    expect(parent.contains(root)).toBe(false)
  })
})
