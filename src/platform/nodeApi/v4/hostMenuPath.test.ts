import { assert, describe, expect, it, onTestFinished } from 'vitest'

import { toLegacyNodeMenu } from '@/composables/graph/nodeMenuBoundary'
import { useContextMenuTranslation } from '@/composables/useContextMenuTranslation'
import { withNodeMenuSource } from '@/lib/litegraph/src/canvas/nodeMenuSource'
import { LGraph, LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { ComfyHandles, PackHandle } from '@/platform/nodeApi/v4/types'
import { hostNodeDef } from '@/platform/nodeApi/v4/defs/__fixtures__/hostNodeTypes'
import { useLitegraphService } from '@/services/litegraphService'
import { stubCanvasGetContext } from '@/utils/__tests__/canvasTestUtils'

import { v4Handles } from './__tests__/publishedApi'
import { registerPublishedTestPack } from './__tests__/testPack'

describe('pack menu entries on the host menu path', () => {
  async function menuHost(
    extend: (comfy: ComfyHandles, packId: PackHandle) => void
  ): Promise<{ canvas: LGraphCanvas; node: LGraphNode }> {
    const comfy = v4Handles()
    const packId = registerPublishedTestPack(comfy)
    extend(comfy, packId)
    await useLitegraphService().registerNodeDef(
      'MenuHost',
      hostNodeDef('MenuHost')
    )
    const patched = ['getCanvasMenuOptions', 'getNodeMenuOptions'] as const
    const descriptors = patched.map((name) =>
      Object.getOwnPropertyDescriptor(LGraphCanvas.prototype, name)
    )
    const contextMenu = LiteGraph.ContextMenu
    onTestFinished(() => {
      patched.forEach((name, index) => {
        const descriptor = descriptors[index]
        if (descriptor)
          Object.defineProperty(LGraphCanvas.prototype, name, descriptor)
      })
      LiteGraph.ContextMenu = contextMenu
    })
    useContextMenuTranslation()
    const graph = new LGraph()
    const node = LiteGraph.createNode('MenuHost')
    assert(node)
    graph.add(node)
    stubCanvasGetContext()
    const element = document.createElement('canvas')
    const canvas = new LGraphCanvas(element, graph, {
      skip_render: true,
      skip_events: true
    })
    return { canvas, node }
  }

  function packItems(comfy: ComfyHandles, packId: PackHandle) {
    onTestFinished(
      comfy.defs.extend(packId, 'MenuHost', (builder) => {
        builder.addMenuItem({ label: 'Pack late', order: 'tools/1', run() {} })
        builder.addMenuItem({ label: 'Pack early', run() {} })
      })
    )
  }

  function legacyItem(node: LGraphNode) {
    node.getExtraMenuOptions = (_canvas, options) => {
      options.push({ content: 'Legacy item', callback: () => {} })
      return []
    }
  }

  it('reach the menu the canvas builds for a node, which both renderers open', async () => {
    const { canvas, node } = await menuHost((comfy, packId) =>
      onTestFinished(
        comfy.defs.extend(packId, 'MenuHost', (builder) =>
          builder.addMenuItem({ label: 'From a pack', run: () => {} })
        )
      )
    )

    const options = canvas.getNodeMenuOptions(node)

    expect(options.map((option) => option?.content)).toContain('From a pack')
  })

  it('sit in the classic menu after the legacy extension items and before Clone, a divider around each section', async () => {
    const { canvas, node } = await menuHost(packItems)
    legacyItem(node)

    const labels = canvas
      .getNodeMenuOptions(node)
      .map((option) => (option ? option.content : null))
    const legacy = labels.indexOf('Legacy item')
    const clone = labels.indexOf('Clone')

    expect(labels.slice(legacy, clone + 1)).toEqual([
      'Legacy item',
      null,
      'Pack early',
      null,
      'Pack late',
      null,
      'Clone'
    ])
    expect(labels.at(-1)).toBe('Remove')
  })

  it('sit in the Nodes 2.0 menu before Delete, a divider before each section, leaving legacy items where they put them', async () => {
    const { canvas, node } = await menuHost(packItems)
    legacyItem(node)
    const source = () =>
      toLegacyNodeMenu(
        [
          { id: 'rename', label: 'Rename', action: () => {} },
          { type: 'divider' },
          { id: 'delete', label: 'Delete', action: () => {} }
        ],
        ''
      )

    const labels = withNodeMenuSource(canvas, source, () =>
      canvas.getNodeMenuOptions(node)
    ).map((option) => (option === null ? '|' : option.content))
    expect(labels).toEqual([
      'Rename',
      '|',
      'Pack early',
      '|',
      'Pack late',
      '|',
      'Delete',
      'Legacy item'
    ])
  })
})
