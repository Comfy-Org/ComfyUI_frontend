import { reportError } from '@comfyorg/telemetry/reportError'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type {
  IContextMenuValue,
  LGraphCanvas
} from '@/lib/litegraph/src/litegraph'
import type { ComfyExtension } from '@/types/comfy'

import { transformCanvasMenu } from './canvasMenuTransform'

vi.mock(import('@comfyorg/telemetry/reportError'))

const canvas = fromPartial<LGraphCanvas>({})

function menu(...labels: string[]): (IContextMenuValue | null)[] {
  return labels.map((content) => ({ content }))
}

function labels(items: (IContextMenuValue | string | null)[]) {
  return items.map((item) => (typeof item === 'string' ? item : item?.content))
}

describe('transformCanvasMenu', () => {
  it('passes the menu through each extension in registration order', () => {
    const extensions: ComfyExtension[] = [
      {
        name: 'first',
        transformCanvasMenu: (items) => [...items, { content: 'First' }]
      },
      { name: 'no transform' },
      {
        name: 'second',
        transformCanvasMenu: (items, given) => [
          ...items.filter((item) => item !== null),
          { content: given === canvas ? 'Second' : 'Wrong canvas' }
        ]
      }
    ]

    const shown = transformCanvasMenu(extensions, canvas, [
      ...menu('Add Group'),
      null
    ])

    expect(labels(shown)).toEqual(['Add Group', 'First', 'Second'])
  })

  it('returns the menu itself when no extension transforms it', () => {
    const items = menu('Add Group', 'Paste')

    expect(transformCanvasMenu([{ name: 'other' }], canvas, items)).toBe(items)
  })

  it('skips a failing hook without changing the menu, reporting each extension once', () => {
    const extensions: ComfyExtension[] = [
      { name: 'no transform' },
      {
        name: 'throws',
        transformCanvasMenu: (items) => {
          items.length = 0
          throw new Error('broken')
        }
      },
      {
        name: 'no array',
        transformCanvasMenu: () => fromAny(undefined)
      },
      {
        name: 'undefined item',
        transformCanvasMenu: (items) => [...items, fromAny(undefined)]
      },
      {
        name: 'works',
        transformCanvasMenu: (items) => [...items, { content: 'Works' }]
      }
    ]

    const first = transformCanvasMenu(extensions, canvas, menu('Paste'))
    const second = transformCanvasMenu(extensions, canvas, menu('Paste'))

    expect(labels(first)).toEqual(['Paste', 'Works'])
    expect(labels(second)).toEqual(['Paste', 'Works'])
    expect(
      vi.mocked(reportError).mock.calls.map(([, options]) => options)
    ).toEqual(
      ['throws', 'no array', 'undefined item'].map((extension) => ({
        surface: 'graph',
        errorType: 'error_running_canvas_menu_transform',
        context: { extension }
      }))
    )
  })
})
