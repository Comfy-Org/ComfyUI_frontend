import { FrontendOnlyNodeType } from '@comfyorg/graph-model/frontendOnlyNodes'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'

class IntSource extends LGraphNode {
  static override type = 'ConnectionMenuIntSource'

  constructor() {
    super('IntSource')
    this.addOutput('out', 'INT')
  }
}

class HiddenFromLists extends LGraphNode {
  static override type = 'ConnectionMenuHidden'
  static override skip_list = true
}

class Reroute extends LGraphNode {
  static override type = FrontendOnlyNodeType.Reroute
  static override skip_list = true
}

function createCanvas(graph: LGraph): LGraphCanvas {
  const el = document.createElement('canvas')
  el.width = 800
  el.height = 600
  el.getContext = vi.fn().mockReturnValue(
    fromPartial<CanvasRenderingContext2D>({
      measureText: vi.fn().mockReturnValue({ width: 50 }),
      getTransform: vi
        .fn()
        .mockReturnValue({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    }),
  )
  el.getBoundingClientRect = vi
    .fn()
    .mockReturnValue({ left: 0, top: 0, width: 800, height: 600 })
  return new LGraphCanvas(el, graph, { skip_render: true })
}

describe('LGraphCanvas.showConnectionMenu slot defaults', () => {
  it.for([
    { preferLinkReroutes: false, listed: true },
    { preferLinkReroutes: true, listed: false },
  ])(
    'lists a skip_list node type: $listed when preferring link reroutes is $preferLinkReroutes',
    ({ preferLinkReroutes, listed }) => {
      const { slot_types_default_out } = LiteGraph
      onTestFinished(() => {
        LiteGraph.slot_types_default_out = slot_types_default_out
        LiteGraph.prefer_link_reroutes = false
      })
      LiteGraph.registerNodeType(HiddenFromLists.type, HiddenFromLists)
      LiteGraph.slot_types_default_out = { INT: [HiddenFromLists.type] }
      LiteGraph.prefer_link_reroutes = preferLinkReroutes
      const graph = new LGraph()
      const canvas = createCanvas(graph)
      const source = new IntSource()
      graph.add(source)

      canvas.showConnectionMenu({
        nodeFrom: source,
        slotFrom: source.outputs[0],
        e: fromPartial({ canvasX: 0, canvasY: 0 }),
      })

      const entries = [...document.querySelectorAll('.litemenu-entry')].map(
        (entry) => entry.textContent,
      )
      expect(entries.includes(HiddenFromLists.type)).toBe(listed)
    },
  )
})

describe('LGraphCanvas.showSearchBox', () => {
  it.for([
    { preferLinkReroutes: false, rerouteListed: true },
    { preferLinkReroutes: true, rerouteListed: false },
  ])(
    'lists Reroute: $rerouteListed while preserving unrelated types when preferring link reroutes is $preferLinkReroutes',
    ({ preferLinkReroutes, rerouteListed }) => {
      const previousPreference = LiteGraph.prefer_link_reroutes
      onTestFinished(() => {
        LiteGraph.prefer_link_reroutes = previousPreference
      })
      LiteGraph.registerNodeType(HiddenFromLists.type, HiddenFromLists)
      LiteGraph.registerNodeType(Reroute.type, Reroute)
      LiteGraph.prefer_link_reroutes = preferLinkReroutes
      const canvas = createCanvas(new LGraph())

      const dialog = canvas.showSearchBox(null, {
        slot_from: null,
        show_all_on_open: true,
        show_all_if_empty: true,
        do_type_filter: false,
      })
      onTestFinished(() => {
        dialog
          .querySelector('input')
          ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      })

      const types = [
        ...dialog.querySelectorAll<HTMLElement>('.lite-search-item'),
      ].map((item) => item.dataset['type'])
      expect(types).toContain(HiddenFromLists.type)
      expect(types.includes(Reroute.type)).toBe(rerouteListed)
    },
  )
})
