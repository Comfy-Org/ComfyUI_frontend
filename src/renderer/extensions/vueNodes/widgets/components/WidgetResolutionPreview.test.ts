import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IWidgetResolutionPreviewOptions } from '@comfyorg/graph-model/widgets'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { resolveNode } from '@/utils/litegraphUtil'

import WidgetResolutionPreview from './WidgetResolutionPreview.vue'
import { registerTestWidget } from './widgetTestUtils'

vi.mock(import('@/utils/litegraphUtil'))

const liveGraphNodes = vi.hoisted(() => ({
  reloads: new Set<() => void>(),
}))

vi.mock(import('@/composables/useLiveGraphNode'), async () => {
  const { computed, onScopeDispose, shallowRef } = await import('vue')
  return {
    useLiveGraphNode: (resolve) => {
      const node = shallowRef(resolve() ?? undefined)
      const reload = () => (node.value = resolve() ?? undefined)
      liveGraphNodes.reloads.add(reload)
      onScopeDispose(() => liveGraphNodes.reloads.delete(reload))
      return computed(() => node.value)
    },
  }
})

function reloadGraph() {
  for (const reload of liveGraphNodes.reloads) reload()
}

const GRAPH_ID = 'test-graph'
const NODE_ID = toNodeId(1)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { megapixelsValue: '{count} MP' },
    },
  },
})

let pinia: Pinia

beforeEach(() => {
  pinia = getActivePinia()!
  const graph = new LGraph()
  graph.id = GRAPH_ID
  const node = new LGraphNode('Resolution')
  node.id = NODE_ID
  graph.add(node)
  vi.mocked(resolveNode).mockReturnValue(node)
})

function registerSibling(name: string, type: string, value: unknown) {
  useWidgetValueStore().registerWidget(widgetId(GRAPH_ID, NODE_ID, name), {
    type,
    value: value as never,
    options: {},
  })
}

function registerDefaultSiblings(
  aspectRatio: string,
  megapixels: number,
  multiple: number,
) {
  registerSibling('aspect_ratio', 'combo', aspectRatio)
  registerSibling('megapixels', 'number', megapixels)
  registerSibling('multiple', 'number', multiple)
}

function renderPreview(options: IWidgetResolutionPreviewOptions = {}) {
  const id = registerTestWidget({
    name: 'preview',
    type: 'resolutionpreview',
    value: null,
    options,
  })
  return render(WidgetResolutionPreview, {
    props: { widgetId: id, nodeId: NODE_ID },
    global: { plugins: [pinia, i18n] },
  })
}

function displayedValue(): string {
  return screen.getByTestId('resolution-preview-value').textContent.trim()
}

describe('WidgetResolutionPreview', () => {
  // Expected values generated from ResolutionSelector.execute in
  // comfy_extras/nodes_resolution.py (Comfy-Org/ComfyUI#16013) — the
  // backend contract tests in that repo pin the same formula.
  it.for([
    ['1:1 (Square)', '1024 × 1024'],
    ['2:3 (Portrait Photo)', '840 × 1256'],
    ['3:2 (Photo)', '1256 × 840'],
    ['3:4 (Portrait Standard)', '888 × 1184'],
    ['4:3 (Standard)', '1184 × 888'],
    ['9:16 (Portrait Widescreen)', '768 × 1368'],
    ['16:9 (Widescreen)', '1368 × 768'],
    ['21:9 (Ultrawide)', '1568 × 672'],
  ] as const)(
    'matches the backend for %s at 1.0 MP ×8',
    ([label, expected]) => {
      registerDefaultSiblings(label, 1.0, 8)
      renderPreview()

      expect(displayedValue()).toBe(expected)
    },
  )

  it('matches the backend for a non-default multiple', () => {
    registerDefaultSiblings('3:4 (Portrait Standard)', 2.0, 32)
    renderPreview()

    expect(displayedValue()).toBe('1248 × 1664')
  })

  it('rounds half-ties to even like Python round()', () => {
    // scale is exactly 1028 here, so width/multiple is an exact 128.5 tie:
    // Math.round would produce 1032, the backend produces 1024.
    registerDefaultSiblings('1:1 (Square)', 1.0078277587890625, 8)
    renderPreview()

    expect(displayedValue()).toBe('1024 × 1024')
  })

  it('supports non-integer ratio labels', () => {
    registerDefaultSiblings('1.85:1 (Cinema)', 1.0, 8)
    renderPreview()

    expect(displayedValue()).toBe('1392 × 752')
  })

  it('updates live when a sibling value changes in the store', async () => {
    registerDefaultSiblings('1:1 (Square)', 1.0, 8)
    renderPreview()
    expect(displayedValue()).toBe('1024 × 1024')

    useWidgetValueStore().setValue(
      widgetId(GRAPH_ID, NODE_ID, 'aspect_ratio'),
      '16:9 (Widescreen)',
    )
    await nextTick()

    expect(displayedValue()).toBe('1368 × 768')
  })

  it('follows sibling changes on the node a reload put in place', async () => {
    registerDefaultSiblings('16:9 (Widescreen)', 1.0, 8)
    renderPreview()
    const staleNode = resolveNode(NODE_ID)
    const graph = staleNode?.graph
    assert.exists(staleNode, 'Expected a node in a graph')
    assert.exists(graph, 'Expected a node in a graph')
    graph.remove(staleNode)
    const reloadedNode = new LGraphNode('Resolution')
    reloadedNode.id = NODE_ID
    graph.add(reloadedNode)
    registerDefaultSiblings('16:9 (Widescreen)', 1.0, 8)
    vi.mocked(resolveNode).mockReturnValue(reloadedNode)
    reloadGraph()
    await nextTick()

    useWidgetValueStore().setValue(
      widgetId(GRAPH_ID, NODE_ID, 'aspect_ratio'),
      '1:1 (Square)',
    )
    await nextTick()

    expect(displayedValue()).toBe('1024 × 1024')
  })

  it('reads siblings through the configured widget names', () => {
    registerSibling('ratio', 'combo', '16:9 (Widescreen)')
    registerSibling('mp', 'number', 0.4)
    registerSibling('resolution_steps', 'number', 32)
    renderPreview({
      ratio_widget: 'ratio',
      megapixels_widget: 'mp',
      multiple_widget: 'resolution_steps',
    })

    expect(displayedValue()).toBe('864 × 480')
  })

  it('renders the placeholder when siblings are not registered', () => {
    renderPreview()

    expect(screen.queryByTestId('resolution-preview-value')).toBeNull()
    expect(screen.getByText('—')).toBeTruthy()
  })

  it('renders the placeholder instead of guessing a missing multiple', () => {
    registerSibling('aspect_ratio', 'combo', '1:1 (Square)')
    registerSibling('megapixels', 'number', 1.0)
    renderPreview()

    expect(screen.queryByTestId('resolution-preview-value')).toBeNull()
    expect(screen.getByText('—')).toBeTruthy()
  })

  it.for([
    { desc: 'a malformed ratio label', ratio: 'Square', mp: 1.0, multiple: 8 },
    {
      desc: 'a zero-component ratio',
      ratio: '0:1 (Degenerate)',
      mp: 1.0,
      multiple: 8,
    },
    {
      desc: 'non-positive megapixels',
      ratio: '1:1 (Square)',
      mp: 0,
      multiple: 8,
    },
    {
      desc: 'a non-numeric megapixels value',
      ratio: '1:1 (Square)',
      mp: '1.0',
      multiple: 8,
    },
    {
      desc: 'a non-positive multiple',
      ratio: '1:1 (Square)',
      mp: 1.0,
      multiple: 0,
    },
  ])('renders the placeholder for $desc', ({ ratio, mp, multiple }) => {
    registerSibling('aspect_ratio', 'combo', ratio)
    registerSibling('megapixels', 'number', mp)
    registerSibling('multiple', 'number', multiple)
    renderPreview()

    expect(screen.queryByTestId('resolution-preview-value')).toBeNull()
    expect(screen.getByText('—')).toBeTruthy()
  })

  it('shows a preview once siblings become registered', async () => {
    renderPreview()
    expect(screen.queryByTestId('resolution-preview-value')).toBeNull()

    registerDefaultSiblings('1:1 (Square)', 1.0, 8)
    await nextTick()

    expect(displayedValue()).toBe('1024 × 1024')
  })
})
