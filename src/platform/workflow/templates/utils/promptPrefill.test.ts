import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import {
  applyPromptPrefill,
  normalizePromptPrefill,
  parsePromptPrefillParam
} from './promptPrefill'

function makeWidget(overrides: Partial<IBaseWidget> = {}): IBaseWidget {
  return fromPartial<IBaseWidget>({
    name: 'text',
    type: 'customtext',
    value: 'default prompt',
    callback: vi.fn(),
    ...overrides
  })
}

function makeNode(
  id: number,
  type: string,
  widgets: IBaseWidget[],
  extra?: {
    isSubgraphNode?: () => boolean
    subgraph?: LGraph
  }
): LGraphNode {
  return fromAny({
    id: toNodeId(id),
    type,
    widgets,
    graph: { setDirtyCanvas: vi.fn() },
    ...extra
  })
}

function makeGraph(nodes: LGraphNode[]): LGraph {
  const byId = new Map<number, LGraphNode>(
    nodes.map((node) => [Number(node.id), node])
  )
  return fromPartial<LGraph>({
    getNodeById: (id) => byId.get(Number(id)) ?? null
  })
}

describe('promptPrefill', () => {
  describe('normalizePromptPrefill / parsePromptPrefillParam', () => {
    it('normalizes both camelCase and snake_case targets with optional subgraphTarget', () => {
      const camel = normalizePromptPrefill({
        text: '  cinematic sunset portrait  ',
        target: {
          nodeId: 6,
          nodeType: 'CLIPTextEncode',
          widgetName: 'text',
          widgetIndex: 0
        }
      })
      expect(camel).toEqual({
        text: 'cinematic sunset portrait',
        target: {
          nodeId: 6,
          nodeType: 'CLIPTextEncode',
          widgetName: 'text',
          widgetIndex: 0
        }
      })

      const snake = parsePromptPrefillParam(
        JSON.stringify({
          text: 'cyberpunk neon rain',
          target: {
            node_id: 37,
            node_type: 'ac99f841-a3de-4329-9564-953b81cf9e16',
            widget_name: 'caption',
            widget_index: 0,
            subgraph_target: {
              subgraph_id: 'ac99f841-a3de-4329-9564-953b81cf9e16',
              node_id: 13,
              node_type: 'MiniMaxMusic3TextEncode',
              widget_name: 'caption',
              widget_index: 0
            }
          }
        })
      )
      expect(snake).toEqual({
        text: 'cyberpunk neon rain',
        target: {
          nodeId: 37,
          nodeType: 'ac99f841-a3de-4329-9564-953b81cf9e16',
          widgetName: 'caption',
          widgetIndex: 0,
          subgraphTarget: {
            subgraphId: 'ac99f841-a3de-4329-9564-953b81cf9e16',
            nodeId: 13,
            nodeType: 'MiniMaxMusic3TextEncode',
            widgetName: 'caption',
            widgetIndex: 0
          }
        }
      })
    })

    it('rejects empty text, oversized payloads, negative widgetIndex, and malformed JSON', () => {
      expect(
        normalizePromptPrefill({
          text: '   ',
          target: {
            nodeId: 6,
            nodeType: 'CLIPTextEncode',
            widgetName: 'text',
            widgetIndex: 0
          }
        })
      ).toBeUndefined()
      expect(
        normalizePromptPrefill({
          text: 'a'.repeat(4097),
          target: {
            nodeId: 6,
            nodeType: 'CLIPTextEncode',
            widgetName: 'text',
            widgetIndex: 0
          }
        })
      ).toBeUndefined()
      expect(
        normalizePromptPrefill({
          text: 'valid',
          target: {
            nodeId: 6,
            nodeType: 'CLIPTextEncode',
            widgetName: 'text',
            widgetIndex: -1
          }
        })
      ).toBeUndefined()
      expect(parsePromptPrefillParam('{not-json')).toBeUndefined()
      expect(parsePromptPrefillParam('x'.repeat(8193))).toBeUndefined()
    })
  })

  describe('applyPromptPrefill', () => {
    it('prefills a matching top-level text widget and invokes its callback', () => {
      const callback = vi.fn()
      const widget = makeWidget({ name: 'text', value: 'old', callback })
      const node = makeNode(6, 'CLIPTextEncode', [widget])
      const graph = makeGraph([node])

      const applied = applyPromptPrefill(graph, {
        text: 'a watercolor fox in a forest',
        target: {
          nodeId: 6,
          nodeType: 'CLIPTextEncode',
          widgetName: 'text',
          widgetIndex: 0
        }
      })

      expect(applied).toBe(true)
      expect(widget.value).toBe('a watercolor fox in a forest')
      expect(callback).toHaveBeenCalledWith(
        'a watercolor fox in a forest',
        undefined,
        node,
        undefined,
        undefined
      )
    })

    it('fails silently without mutating when nodeType, widgetName, widgetIndex, or widget type drifts', () => {
      const textWidget = makeWidget({ name: 'text', value: 'original' })
      const numWidget = makeWidget({
        name: 'seed',
        type: 'number',
        value: 42
      })
      const node = makeNode(6, 'CLIPTextEncode', [textWidget, numWidget])
      const graph = makeGraph([node])

      // Wrong nodeType
      expect(
        applyPromptPrefill(graph, {
          text: 'mutated',
          target: {
            nodeId: 6,
            nodeType: 'DifferentNode',
            widgetName: 'text',
            widgetIndex: 0
          }
        })
      ).toBe(false)

      // Wrong widgetName at widgetIndex
      expect(
        applyPromptPrefill(graph, {
          text: 'mutated',
          target: {
            nodeId: 6,
            nodeType: 'CLIPTextEncode',
            widgetName: 'prompt',
            widgetIndex: 0
          }
        })
      ).toBe(false)

      // Non-text widget
      expect(
        applyPromptPrefill(graph, {
          text: 'mutated',
          target: {
            nodeId: 6,
            nodeType: 'CLIPTextEncode',
            widgetName: 'seed',
            widgetIndex: 1
          }
        })
      ).toBe(false)

      expect(textWidget.value).toBe('original')
      expect(numWidget.value).toBe(42)
    })

    it('prefills nested subgraph targets and syncs matching promoted outer widgets', () => {
      const innerWidget = makeWidget({ name: 'caption', value: 'old inner' })
      const innerNode = makeNode(13, 'MiniMaxMusic3TextEncode', [innerWidget])
      const subgraph = fromPartial<LGraph>({
        id: 'ac99f841-a3de-4329-9564-953b81cf9e16',
        getNodeById: (id) => (Number(id) === 13 ? innerNode : null)
      })
      const outerWidget = makeWidget({ name: 'caption', value: 'old outer' })
      const outerNode = makeNode(
        37,
        'ac99f841-a3de-4329-9564-953b81cf9e16',
        [outerWidget],
        {
          isSubgraphNode: () => true,
          subgraph
        }
      )
      const graph = makeGraph([outerNode])

      const applied = applyPromptPrefill(graph, {
        text: 'upbeat synthwave track',
        target: {
          nodeId: 37,
          nodeType: 'ac99f841-a3de-4329-9564-953b81cf9e16',
          widgetName: 'caption',
          widgetIndex: 0,
          subgraphTarget: {
            nodeId: 13,
            widgetName: 'caption',
            widgetIndex: 0
          }
        }
      })

      expect(applied).toBe(true)
      expect(innerWidget.value).toBe('upbeat synthwave track')
      expect(outerWidget.value).toBe('upbeat synthwave track')
    })

    it('fails silently when subgraph target does not match a real subgraph node', () => {
      const widget = makeWidget({ name: 'caption', value: 'untouched' })
      const plainNode = makeNode(37, 'ac99f841-a3de-4329-9564-953b81cf9e16', [
        widget
      ])
      const graph = makeGraph([plainNode])

      const applied = applyPromptPrefill(graph, {
        text: 'should not apply',
        target: {
          nodeId: 37,
          nodeType: 'ac99f841-a3de-4329-9564-953b81cf9e16',
          widgetName: 'caption',
          widgetIndex: 0,
          subgraphTarget: {
            nodeId: 13,
            widgetName: 'caption',
            widgetIndex: 0
          }
        }
      })

      expect(applied).toBe(false)
      expect(widget.value).toBe('untouched')
    })
  })
})
