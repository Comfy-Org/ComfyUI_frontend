import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { buildStructuredMenu } from '@/composables/graph/contextMenuConverter'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  composerFor,
  options
} from '@/workbench/extensions/agent/proto/des1270'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import {
  askAgentContextMenuItems,
  askAgentMenuOption,
  menuTargets
} from './canvasAgentMenu'

function node(id: number, title: string) {
  const created = new LGraphNode(title)
  created.id = toNodeId(id)
  return created
}

const a = node(1, 'CLIP Text Encode (Prompt)')
const b = node(2, 'KSampler')
const c = node(3, 'VAE Decode')

function canvasWith(selected: LGraphNode[]) {
  const canvas = fromPartial<LGraphCanvas>({
    selectedItems: new Set(selected),
    selectNodes: vi.fn()
  })
  useCanvasStore().canvas = canvas
  return canvas
}

describe('Ask agent in the node menu', () => {
  beforeEach(() => {
    composerFor.value = null
    useAgentPanelStore().enabled = true
    options.value = { ...options.value, nodeMenuAsk: 'on' }
  })

  it('is missing while the ✦ is off on the canvas', () => {
    const before = options.value
    options.value = { ...before, reveal: 'off' }
    expect(askAgentMenuOption([a])).toBeUndefined()
    options.value = before
  })

  it('is missing while the agent is off', () => {
    useAgentPanelStore().enabled = false
    expect(askAgentMenuOption([a])).toBeUndefined()
  })

  it('uses the ✦ icon and has no shortcut', () => {
    expect(askAgentMenuOption([a])).toMatchObject({
      label: 'Ask agent',
      icon: 'icon-[lucide--astroid]'
    })
    expect(askAgentMenuOption([a])?.shortcut).toBeUndefined()
  })

  it('opens the composer for every selected node', () => {
    const canvas = canvasWith([a, b])

    askAgentMenuOption(menuTargets(a, [a, b]))?.action?.()

    expect(composerFor.value?.ids).toEqual(['1', '2'])
    expect(canvas.selectNodes).not.toHaveBeenCalled()
  })

  it('targets and selects only the right-clicked node when it is outside the selection', () => {
    const canvas = canvasWith([a, b])

    askAgentMenuOption(menuTargets(c, [a, b]))?.action?.()

    expect(composerFor.value?.ids).toEqual(['3'])
    expect(canvas.selectNodes).toHaveBeenCalledWith([c])
  })

  it('adds the same item to the classic canvas right-click menu', () => {
    canvasWith([a, b])

    const [item] = askAgentContextMenuItems(b)
    expect(item.content).toBe('Ask agent')
    void item.callback?.call(item as never)

    expect(composerFor.value?.ids).toEqual(['1', '2'])
  })

  it('sorts second, in its own group between Duplicate and Bypass', () => {
    const menu = buildStructuredMenu([
      { label: 'Bypass', source: 'vue' },
      { label: 'Duplicate', source: 'vue' },
      { label: 'Rename', source: 'vue' },
      { label: 'Ask agent', source: 'vue' },
      { label: 'Ask agent', source: 'litegraph' }
    ])

    expect(menu.map((o) => o.label ?? o.type)).toEqual([
      'Rename',
      'Duplicate',
      'divider',
      'Ask agent',
      'divider',
      'Bypass'
    ])
  })
})
