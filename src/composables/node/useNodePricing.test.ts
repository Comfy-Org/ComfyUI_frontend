import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createMockLGraphNode } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import {
  LGraph,
  LGraphEventMode,
  LGraphNode,
  LiteGraph,
} from '@comfyorg/litegraph/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import type { Subgraph } from '@comfyorg/litegraph/subgraph/Subgraph'
import type { SubgraphNode } from '@comfyorg/litegraph/subgraph/SubgraphNode'
import type { ComfyNodeDef, PriceBadge } from '@comfyorg/object-info-parser'
import {
  evaluateNodeDefPricing,
  formatCreditsListValue,
  formatCreditsRangeValue,
  formatCreditsValue,
  formatPricingResult,
} from '@comfyorg/shared-frontend-utils/nodePricing'
import { assert, beforeEach, describe, expect, it } from 'vitest'

import { CREDITS_PER_USD, formatCredits } from '@/base/credits/comfyCredits'
import { useNodePricing } from '@/composables/node/useNodePricing'

// -----------------------------------------------------------------------------
// Test Types
// -----------------------------------------------------------------------------

interface MockNodeWidget {
  name: string
  value: unknown
  type: string
}

interface MockNodeInput {
  name: string
  link: number | null
}

interface MockNodeData {
  name: string
  api_node: boolean
  price_badge?: PriceBadge
}

// -----------------------------------------------------------------------------
// Test Helpers
// -----------------------------------------------------------------------------

/**
 * Determine if a number should display 1 decimal place.
 * Shows decimal only when the first decimal digit is non-zero.
 */
const shouldShowDecimal = (value: number): boolean => {
  const rounded = Math.round(value * 10) / 10
  return rounded % 1 !== 0
}

const creditValue = (usd: number): string => {
  const rawCredits = usd * CREDITS_PER_USD
  return formatCredits({
    value: rawCredits,
    numberOptions: {
      minimumFractionDigits: 0,
      maximumFractionDigits: shouldShowDecimal(rawCredits) ? 1 : 0,
    },
  })
}

const creditsLabel = (usd: number, suffix = '/Run'): string =>
  `${creditValue(usd)} credits${suffix}`

/**
 * Create a mock node with price_badge for testing JSONata-based pricing.
 */
function createMockNodeWithPriceBadge(
  nodeTypeName: string,
  priceBadge: PriceBadge,
  widgets: Array<{ name: string; value: unknown }> = [],
  inputs: Array<{ name: string; connected?: boolean }> = [],
): LGraphNode {
  const mockWidgets = widgets.map(({ name, value }) => ({
    name,
    value,
    type: 'combo',
  }))

  const mockInputs: MockNodeInput[] = inputs.map(({ name, connected }) => ({
    name,
    link: connected ? 1 : null,
  }))

  const baseNode = createMockLGraphNode()
  return Object.assign(baseNode, {
    widgets: mockWidgets,
    inputs: mockInputs,
    isInputConnected: (slot: number) => mockInputs[slot]?.link != null,
    constructor: {
      nodeData: {
        name: nodeTypeName,
        api_node: true,
        price_badge: priceBadge,
      },
    },
  })
}

/** Helper to create a price badge with defaults */
const priceBadge = (
  expr: string,
  widgets: Array<{ name: string; type: string }> = [],
  inputs: string[] = [],
  inputGroups: string[] = [],
): PriceBadge => ({
  engine: 'jsonata',
  expr,
  depends_on: { widgets, inputs, input_groups: inputGroups },
})

/** Helper to create a mock node for edge case testing */
function createMockNode(
  nodeData: MockNodeData,
  widgets: MockNodeWidget[] = [],
  inputs: MockNodeInput[] = [],
): LGraphNode {
  const baseNode = createMockLGraphNode()
  return Object.assign(baseNode, {
    widgets,
    inputs,
    isInputConnected: (slot: number) => inputs[slot]?.link != null,
    constructor: { nodeData },
  })
}

function drainMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe('useNodePricing', () => {
  describe('static expressions', () => {
    it('should evaluate simple static USD price', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestStaticNode',
        priceBadge('{"type":"usd","usd":0.05}'),
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.05)),
        { interval: 1 },
      )
    })

    it('should evaluate static text result', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestTextNode',
        priceBadge('{"type":"text","text":"Free"}'),
      )

      await vi.waitFor(() => expect(getNodeDisplayPrice(node)).toBe('Free'), {
        interval: 1,
      })
    })
  })

  describe('widget value normalization', () => {
    it('should handle INT widget as number', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestIntNode',
        priceBadge('{"type":"usd","usd": widgets.count * 0.01}', [
          { name: 'count', type: 'INT' },
        ]),
        [{ name: 'count', value: 5 }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.05)),
        { interval: 1 },
      )
    })

    it('caches per signature so base and override reads both settle', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestSignatureNode',
        priceBadge('{"type":"text","text": widgets.prompt}', [
          { name: 'prompt', type: 'STRING' },
        ]),
        [{ name: 'prompt', value: 'inner' }],
      )
      const overrides = new Map([['prompt', 'outer']])

      getNodeDisplayPrice(node)
      getNodeDisplayPrice(node, overrides)
      await vi.waitFor(
        () => {
          expect(getNodeDisplayPrice(node)).toBe('inner')
          expect(getNodeDisplayPrice(node, overrides)).toBe('outer')
        },
        { interval: 1 },
      )
      expect(getNodeDisplayPrice(node)).toBe('inner')
    })

    it('should handle FLOAT widget as number', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestFloatNode',
        priceBadge('{"type":"usd","usd": widgets.rate * 10}', [
          { name: 'rate', type: 'FLOAT' },
        ]),
        [{ name: 'rate', value: 0.05 }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.5)),
        { interval: 1 },
      )
    })

    it('should handle COMBO widget with numeric value', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestComboNumericNode',
        priceBadge('{"type":"usd","usd": widgets.duration * 0.07}', [
          { name: 'duration', type: 'COMBO' },
        ]),
        [{ name: 'duration', value: 5 }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.35)),
        { interval: 1 },
      )
    })

    it('should handle COMBO widget with string value', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestComboStringNode',
        priceBadge(
          '(widgets.mode = "pro") ? {"type":"usd","usd":0.10} : {"type":"usd","usd":0.05}',
          [{ name: 'mode', type: 'COMBO' }],
        ),
        [{ name: 'mode', value: 'Pro' }], // Should be lowercased to "pro"
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )
    })

    it('should handle BOOLEAN widget', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestBooleanNode',
        priceBadge('{"type":"usd","usd": widgets.premium ? 0.10 : 0.05}', [
          { name: 'premium', type: 'BOOLEAN' },
        ]),
        [{ name: 'premium', value: true }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )
    })

    it('should handle STRING widget (lowercased)', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestStringNode',
        priceBadge(
          '$contains(widgets.model, "pro") ? {"type":"usd","usd":0.10} : {"type":"usd","usd":0.05}',
          [{ name: 'model', type: 'STRING' }],
        ),
        [{ name: 'model', value: 'ProModel' }], // Should be lowercased to "promodel"
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )
    })
  })

  describe('complex expressions', () => {
    it('should handle lookup tables', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestLookupNode',
        priceBadge(
          `(
            $rates := {"720p": 0.05, "1080p": 0.10};
            {"type":"usd","usd": $lookup($rates, widgets.resolution)}
          )`,
          [{ name: 'resolution', type: 'COMBO' }],
        ),
        [{ name: 'resolution', value: '1080p' }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )
    })

    it('should handle multiple widgets', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestMultiWidgetNode',
        priceBadge(
          `(
            $rate := (widgets.mode = "pro") ? 0.10 : 0.05;
            {"type":"usd","usd": $rate * widgets.duration}
          )`,
          [
            { name: 'mode', type: 'COMBO' },
            { name: 'duration', type: 'INT' },
          ],
        ),
        [
          { name: 'mode', value: 'pro' },
          { name: 'duration', value: 10 },
        ],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(1.0)),
        { interval: 1 },
      )
    })

    it('should handle conditional pricing based on widget values', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestConditionalNode',
        priceBadge(
          `(
            $mode := (widgets.resolution = "720p") ? "std" : "pro";
            $rates := {"std": 0.084, "pro": 0.112};
            {"type":"usd","usd": $lookup($rates, $mode) * widgets.duration}
          )`,
          [
            { name: 'resolution', type: 'COMBO' },
            { name: 'duration', type: 'COMBO' },
          ],
        ),
        [
          { name: 'resolution', value: '1080p' },
          { name: 'duration', value: 5 },
        ],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.56)),
        { interval: 1 },
      )
    })
  })

  describe('range and list results', () => {
    it('should format range_usd result', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestRangeNode',
        priceBadge('{"type":"range_usd","min_usd":0.05,"max_usd":0.10}'),
      )

      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(node)).toMatch(
            /\d+\.?\d*-\d+\.?\d* credits\/Run/,
          ),
        { interval: 1 },
      )
    })

    it('should format list_usd result', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestListNode',
        priceBadge('{"type":"list_usd","usd":[0.05, 0.10, 0.15]}'),
      )

      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(node)).toMatch(
            /\d+\.?\d*\/\d+\.?\d*\/\d+\.?\d* credits\/Run/,
          ),
        { interval: 1 },
      )
    })

    it('should respect custom suffix in format options', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestSuffixNode',
        priceBadge('{"type":"usd","usd":0.07,"format":{"suffix":"/second"}}'),
      )

      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.07, '/second')),
        { interval: 1 },
      )
    })

    it('should add approximate prefix when specified', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestApproximateNode',
        priceBadge('{"type":"usd","usd":0.05,"format":{"approximate":true}}'),
      )

      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(node)).toMatch(
            /^~\d+\.?\d* credits\/Run$/,
          ),
        { interval: 1 },
      )
    })

    it('should add note suffix when specified', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestNoteNode',
        priceBadge('{"type":"usd","usd":0.05,"format":{"note":"(estimated)"}}'),
      )

      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(node)).toMatch(
            /credits\/Run \(estimated\)$/,
          ),
        { interval: 1 },
      )
    })

    it('should combine approximate prefix and note suffix', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestCombinedFormatNode',
        priceBadge(
          '{"type":"usd","usd":0.05,"format":{"approximate":true,"note":"(beta)","suffix":"/image"}}',
        ),
      )

      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(node)).toMatch(
            /^~\d+\.?\d* credits\/image \(beta\)$/,
          ),
        { interval: 1 },
      )
    })

    it('should use custom separator for list_usd', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestListSeparatorNode',
        priceBadge(
          '{"type":"list_usd","usd":[0.05, 0.10],"format":{"separator":" or "}}',
        ),
      )

      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(node)).toMatch(
            /\d+\.?\d* or \d+\.?\d* credits\/Run/,
          ),
        { interval: 1 },
      )
    })
  })

  describe('input connectivity', () => {
    it('should handle connected input check', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestInputNode',
        priceBadge(
          'inputs.image.connected ? {"type":"usd","usd":0.10} : {"type":"usd","usd":0.05}',
          [],
          ['image'],
        ),
        [],
        [{ name: 'image', connected: true }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )
    })

    it('should handle disconnected input check', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestInputDisconnectedNode',
        priceBadge(
          'inputs.image.connected ? {"type":"usd","usd":0.10} : {"type":"usd","usd":0.05}',
          [],
          ['image'],
        ),
        [],
        [{ name: 'image', connected: false }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.05)),
        { interval: 1 },
      )
    })
  })

  describe('edge cases', () => {
    it('should return empty string for non-API nodes', () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNode({
        name: 'RegularNode',
        api_node: false,
      })

      const price = getNodeDisplayPrice(node)
      expect(price).toBe('')
    })

    it('should return empty string for nodes without price_badge', () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNode({
        name: 'ApiNodeNoPricing',
        api_node: true,
      })

      const price = getNodeDisplayPrice(node)
      expect(price).toBe('')
    })

    it('should handle null widget value gracefully', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestNullWidgetNode',
        priceBadge(
          '{"type":"usd","usd": (widgets.count != null) ? widgets.count * 0.01 : 0.05}',
          [{ name: 'count', type: 'INT' }],
        ),
        [{ name: 'count', value: null }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.05)),
        { interval: 1 },
      )
    })

    it('should handle missing widget gracefully', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestMissingWidgetNode',
        priceBadge(
          '{"type":"usd","usd": (widgets.count != null) ? widgets.count * 0.01 : 0.05}',
          [{ name: 'count', type: 'INT' }],
        ),
        [],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.05)),
        { interval: 1 },
      )
    })

    it('should handle undefined widget value gracefully', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestUndefinedWidgetNode',
        priceBadge(
          '{"type":"usd","usd": (widgets.count != null) ? widgets.count * 0.01 : 0.05}',
          [{ name: 'count', type: 'INT' }],
        ),
        [{ name: 'count', value: undefined }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.05)),
        { interval: 1 },
      )
    })
  })

  describe('reactive revision', () => {
    it('bumps pricingRevision after an async evaluation resolves (Nodes 1.0 mode)', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestRevisionNode',
        priceBadge('{"type":"usd","usd":0.05}'),
      )

      const before = pricingRevision.value
      getNodeDisplayPrice(node)
      await vi.waitFor(
        () => expect(pricingRevision.value).toBeGreaterThan(before),
        { interval: 1 },
      )
    })

    it('bumps the per-node revision ref after async evaluation resolves in VueNodes mode', async () => {
      const { getNodeDisplayPrice, getNodeRevisionRef, pricingRevision } =
        useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestVueNodeRevision',
        priceBadge('{"type":"usd","usd":0.05}'),
      )

      LiteGraph.vueNodesMode = true
      try {
        const nodeId = node.id
        const revBefore = getNodeRevisionRef(nodeId).value
        const tickBefore = pricingRevision.value

        getNodeDisplayPrice(node)
        await vi.waitFor(
          () => {
            expect(getNodeRevisionRef(nodeId).value).toBeGreaterThan(revBefore)
            expect(pricingRevision.value).toBeGreaterThan(tickBefore)
          },
          { interval: 1 },
        )
      } finally {
        LiteGraph.vueNodesMode = false
      }
    })

    it('returns the cached label on a second call with the same signature', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestCachedSignatureNode',
        priceBadge('{"type":"usd","usd":0.05}'),
      )

      // First call schedules eval; second call (after resolution) is a cache hit.
      const revisionBeforeEvaluation = pricingRevision.value
      expect(getNodeDisplayPrice(node)).toBe('')
      await vi.waitFor(
        () =>
          expect(pricingRevision.value).toBeGreaterThan(
            revisionBeforeEvaluation,
          ),
        { interval: 1 },
      )
      const first = getNodeDisplayPrice(node)
      expect(first).toBe(creditsLabel(0.05))

      const tickAfterFirst = pricingRevision.value
      const second = getNodeDisplayPrice(node)
      // Cache-hit path must not schedule a new evaluation, so no further tick.
      await drainMicrotasks()

      expect(second).toBe(first)
      expect(pricingRevision.value).toBe(tickAfterFirst)
    })
  })

  describe('failed evaluation caching', () => {
    it('recovers the price badge when a failed string value is corrected to its numeric equivalent', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const rule = priceBadge('{"type":"usd","usd": widgets.steps * 0.01}', [
        { name: 'steps', type: 'COMBO' },
      ])
      const numericNode = createMockNodeWithPriceBadge(
        'TestNumericPriceBadgeNode',
        rule,
        [{ name: 'steps', value: 10 }],
      )
      const correctedNode = createMockNodeWithPriceBadge(
        'TestCorrectedPriceBadgeNode',
        rule,
        [{ name: 'steps', value: '10' }],
      )

      await vi.waitFor(
        () => expect(getNodeDisplayPrice(numericNode)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )

      const revisionBeforeFailure = pricingRevision.value
      expect(getNodeDisplayPrice(correctedNode)).toBe('')
      await vi.waitFor(
        () =>
          expect(pricingRevision.value).toBeGreaterThan(revisionBeforeFailure),
        { interval: 1 },
      )
      expect(getNodeDisplayPrice(correctedNode)).toBe('')

      const stepsWidget = correctedNode.widgets?.find(
        (widget) => widget.name === 'steps',
      )
      assert.exists(stepsWidget, 'Expected a steps widget')
      stepsWidget.value = 10

      expect(getNodeDisplayPrice(correctedNode)).toBe('')
      await vi.waitFor(
        () =>
          expect(getNodeDisplayPrice(correctedNode)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )
    })

    it('does not retry a failed price badge evaluation for an unchanged value', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestFailedPriceBadgeCacheNode',
        priceBadge('{"type":"usd","usd": widgets.steps * 0.01}', [
          { name: 'steps', type: 'COMBO' },
        ]),
        [{ name: 'steps', value: '10' }],
      )

      const revisionBeforeFailure = pricingRevision.value
      expect(getNodeDisplayPrice(node)).toBe('')
      await vi.waitFor(
        () =>
          expect(pricingRevision.value).toBeGreaterThan(revisionBeforeFailure),
        { interval: 1 },
      )
      const revisionAfterFailure = pricingRevision.value

      expect(getNodeDisplayPrice(node)).toBe('')
      await drainMicrotasks()
      expect(pricingRevision.value).toBe(revisionAfterFailure)
    })
  })

  describe('getNodeRevisionRef', () => {
    it('should return a ref for a node ID', () => {
      const { getNodeRevisionRef } = useNodePricing()
      const ref = getNodeRevisionRef(toNodeId('node-1'))

      expect(ref).toBeDefined()
      expect(ref.value).toBe(0)
    })

    it('should return the same ref for the same node ID', () => {
      const { getNodeRevisionRef } = useNodePricing()
      const ref1 = getNodeRevisionRef(toNodeId('node-same'))
      const ref2 = getNodeRevisionRef(toNodeId('node-same'))

      expect(ref1).toBe(ref2)
    })

    it('should return different refs for different node IDs', () => {
      const { getNodeRevisionRef } = useNodePricing()
      const ref1 = getNodeRevisionRef(toNodeId('node-a'))
      const ref2 = getNodeRevisionRef(toNodeId('node-b'))

      expect(ref1).not.toBe(ref2)
    })

    it('should handle both string and number node IDs', () => {
      const { getNodeRevisionRef } = useNodePricing()
      const refFromNumber = getNodeRevisionRef(toNodeId(123))
      const refFromString = getNodeRevisionRef(toNodeId('123'))

      expect(refFromNumber).toBe(refFromString)
    })
  })

  describe('error handling', () => {
    it('should return empty string for invalid JSONata expression', () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestInvalidExprNode',
        // Invalid JSONata syntax (unclosed parenthesis)
        priceBadge('{"type":"usd","usd": (widgets.count * 0.01'),
      )

      // Should not crash, just return empty
      expect(getNodeDisplayPrice(node)).toBe('')
    })

    it('should return empty string for expression that throws at runtime', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestRuntimeErrorNode',
        // Expression that will fail at runtime (calling function on undefined)
        priceBadge('$lookup(undefined, "key")'),
      )

      const revisionBeforeEvaluation = pricingRevision.value
      expect(getNodeDisplayPrice(node)).toBe('')
      await vi.waitFor(
        () =>
          expect(pricingRevision.value).toBeGreaterThan(
            revisionBeforeEvaluation,
          ),
        { interval: 1 },
      )
      expect(getNodeDisplayPrice(node)).toBe('')
    })

    it('should return empty string for invalid PricingResult type', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestInvalidResultTypeNode',
        // Returns object with invalid type field
        priceBadge('{"type":"invalid_type","value":123}'),
      )

      const revisionBeforeEvaluation = pricingRevision.value
      expect(getNodeDisplayPrice(node)).toBe('')
      await vi.waitFor(
        () =>
          expect(pricingRevision.value).toBeGreaterThan(
            revisionBeforeEvaluation,
          ),
        { interval: 1 },
      )
      expect(getNodeDisplayPrice(node)).toBe('')
    })

    it('should handle legacy format without type field', async () => {
      const { getNodeDisplayPrice } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestLegacyFormatNode',
        // Returns object without type field (legacy format)
        priceBadge('{"usd":0.05}'),
      )

      // Legacy format {usd: number} is supported
      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.05)),
        { interval: 1 },
      )
    })

    it('should return empty string for non-object result', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestNonObjectNode',
        // Returns a plain number instead of PricingResult object
        priceBadge('0.05'),
      )

      const revisionBeforeEvaluation = pricingRevision.value
      expect(getNodeDisplayPrice(node)).toBe('')
      await vi.waitFor(
        () =>
          expect(pricingRevision.value).toBeGreaterThan(
            revisionBeforeEvaluation,
          ),
        { interval: 1 },
      )
      expect(getNodeDisplayPrice(node)).toBe('')
    })

    it('should return empty string for null result', async () => {
      const { getNodeDisplayPrice, pricingRevision } = useNodePricing()
      const node = createMockNodeWithPriceBadge(
        'TestNullResultNode',
        priceBadge('null'),
      )

      const revisionBeforeEvaluation = pricingRevision.value
      expect(getNodeDisplayPrice(node)).toBe('')
      await vi.waitFor(
        () =>
          expect(pricingRevision.value).toBeGreaterThan(
            revisionBeforeEvaluation,
          ),
        { interval: 1 },
      )
      expect(getNodeDisplayPrice(node)).toBe('')
    })
  })

  describe('input_groups connectivity', () => {
    it('should count connected inputs in a group', async () => {
      const { getNodeDisplayPrice } = useNodePricing()

      // Create a node with autogrow-style inputs (group.input1, group.input2, etc.)
      const node = createMockNode(
        {
          name: 'TestInputGroupNode',
          api_node: true,
          price_badge: {
            engine: 'jsonata',
            expr: '{"type":"usd","usd": inputGroups.videos * 0.05}',
            depends_on: {
              widgets: [],
              inputs: [],
              input_groups: ['videos'],
            },
          },
        },
        [],
        [
          { name: 'videos.clip1', link: 1 }, // connected
          { name: 'videos.clip2', link: 2 }, // connected
          { name: 'videos.clip3', link: null }, // disconnected
          { name: 'other_input', link: 3 }, // connected but not in group
        ],
      )

      // 2 connected inputs in 'videos' group * 0.05 = 0.10
      await vi.waitFor(
        () => expect(getNodeDisplayPrice(node)).toBe(creditsLabel(0.1)),
        { interval: 1 },
      )
    })
  })

  describe('decimal formatting', () => {
    describe('shouldShowDecimal helper', () => {
      it('should return true when first decimal digit is non-zero', () => {
        expect(shouldShowDecimal(10.5)).toBe(true)
        expect(shouldShowDecimal(10.1)).toBe(true)
        expect(shouldShowDecimal(10.9)).toBe(true)
        expect(shouldShowDecimal(1.5)).toBe(true)
      })

      it('should return false for whole numbers', () => {
        expect(shouldShowDecimal(10)).toBe(false)
        expect(shouldShowDecimal(10.0)).toBe(false)
        expect(shouldShowDecimal(1)).toBe(false)
        expect(shouldShowDecimal(100)).toBe(false)
      })

      it('should return false when decimal rounds to zero', () => {
        // 10.04 rounds to 10.0, so no decimal shown
        expect(shouldShowDecimal(10.04)).toBe(false)
        expect(shouldShowDecimal(10.049)).toBe(false)
      })

      it('should return true when decimal rounds to non-zero', () => {
        // 10.05 rounds to 10.1, so decimal shown
        expect(shouldShowDecimal(10.05)).toBe(true)
        expect(shouldShowDecimal(10.06)).toBe(true)
        // 10.45 rounds to 10.5
        expect(shouldShowDecimal(10.45)).toBe(true)
      })
    })

    describe('credit value formatting', () => {
      it('should show decimal for USD values that result in fractional credits', () => {
        // $0.05 * 211 = 10.55 credits → "10.6"
        const value1 = creditValue(0.05)
        expect(value1).toBe('10.6')

        // $0.10 * 211 = 21.1 credits → "21.1"
        const value2 = creditValue(0.1)
        expect(value2).toBe('21.1')
      })

      it('should not show decimal for USD values that result in whole credits', () => {
        // $1.00 * 211 = 211 credits → "211"
        const value = creditValue(1.0)
        expect(value).toBe('211')
      })

      it('should not show decimal when credits round to whole number', () => {
        // Find a USD value that results in credits close to a whole number
        // $0.0473933... * 211 ≈ 10.0 credits
        // Let's use a value that gives us ~10.02 credits which rounds to 10.0
        const usd = 10.02 / CREDITS_PER_USD // ~0.0475 USD → ~10.02 credits
        const value = creditValue(usd)
        expect(value).toBe('10')
      })
    })

    describe('integration with pricing display', () => {
      it('should display decimal in badge for fractional credits', async () => {
        const { getNodeDisplayPrice } = useNodePricing()
        // $0.05 * 211 = 10.55 credits → "10.6 credits/Run"
        const node = createMockNodeWithPriceBadge(
          'TestDecimalNode',
          priceBadge('{"type":"usd","usd":0.05}'),
        )

        await vi.waitFor(
          () => expect(getNodeDisplayPrice(node)).toBe('10.6 credits/Run'),
          { interval: 1 },
        )
      })

      it('should not display decimal in badge for whole credits', async () => {
        const { getNodeDisplayPrice } = useNodePricing()
        // $1.00 * 211 = 211 credits → "211 credits/Run"
        const node = createMockNodeWithPriceBadge(
          'TestWholeCreditsNode',
          priceBadge('{"type":"usd","usd":1.00}'),
        )

        await vi.waitFor(
          () => expect(getNodeDisplayPrice(node)).toBe('211 credits/Run'),
          { interval: 1 },
        )
      })

      it('should handle range with mixed decimal display', async () => {
        const { getNodeDisplayPrice } = useNodePricing()
        // min: $0.05 * 211 = 10.55 → 10.6
        // max: $1.00 * 211 = 211 → 211
        const node = createMockNodeWithPriceBadge(
          'TestMixedRangeNode',
          priceBadge('{"type":"range_usd","min_usd":0.05,"max_usd":1.00}'),
        )

        await vi.waitFor(
          () => expect(getNodeDisplayPrice(node)).toBe('10.6-211 credits/Run'),
          { interval: 1 },
        )
      })
    })
  })
})

// -----------------------------------------------------------------------------
// formatPricingResult Tests
// -----------------------------------------------------------------------------

describe('formatPricingResult', () => {
  describe('type: usd', () => {
    it('should format usd result', () => {
      const result = formatPricingResult({ type: 'usd', usd: 0.05 })
      expect(result).toBe('10.6 credits/Run')
    })

    it('should return valueOnly format', () => {
      const result = formatPricingResult(
        { type: 'usd', usd: 0.05 },
        { valueOnly: true },
      )
      expect(result).toBe('10.6')
    })

    it('should handle approximate prefix in valueOnly mode', () => {
      const result = formatPricingResult(
        { type: 'usd', usd: 0.05, format: { approximate: true } },
        { valueOnly: true },
      )
      expect(result).toBe('~10.6')
    })

    it('should return empty for null usd', () => {
      const result = formatPricingResult({ type: 'usd', usd: null as never })
      expect(result).toBe('')
    })
  })

  describe('type: range_usd', () => {
    it('should format range result', () => {
      const result = formatPricingResult({
        type: 'range_usd',
        min_usd: 0.05,
        max_usd: 0.1,
      })
      expect(result).toBe('10.6-21.1 credits/Run')
    })

    it('should return valueOnly format', () => {
      const result = formatPricingResult(
        { type: 'range_usd', min_usd: 0.05, max_usd: 0.1 },
        { valueOnly: true },
      )
      expect(result).toBe('10.6-21.1')
    })

    it('should collapse range when min equals max', () => {
      const result = formatPricingResult(
        { type: 'range_usd', min_usd: 0.05, max_usd: 0.05 },
        { valueOnly: true },
      )
      expect(result).toBe('10.6')
    })
  })

  describe('type: list_usd', () => {
    it('should format list result', () => {
      const result = formatPricingResult({
        type: 'list_usd',
        usd: [0.05, 0.1, 0.15],
      })
      expect(result).toMatch(/\d+\.?\d*\/\d+\.?\d*\/\d+\.?\d* credits\/Run/)
    })

    it('should return valueOnly format', () => {
      const result = formatPricingResult(
        { type: 'list_usd', usd: [0.05, 0.1] },
        { valueOnly: true },
      )
      expect(result).toBe('10.6/21.1')
    })
  })

  describe('type: text', () => {
    it('should return text as-is', () => {
      const result = formatPricingResult({ type: 'text', text: 'Free' })
      expect(result).toBe('Free')
    })
  })

  describe('legacy format', () => {
    it('should handle {usd: number} without type field', () => {
      const result = formatPricingResult({ usd: 0.05 })
      expect(result).toBe('10.6 credits/Run')
    })

    it('should return valueOnly for legacy format', () => {
      const result = formatPricingResult({ usd: 0.05 }, { valueOnly: true })
      expect(result).toBe('10.6')
    })
  })

  describe('invalid inputs', () => {
    it('should return empty for invalid type', () => {
      const result = formatPricingResult({ type: 'invalid' })
      expect(result).toBe('')
    })

    it('should return empty for null', () => {
      const result = formatPricingResult(null)
      expect(result).toBe('')
    })

    it('should return empty for undefined', () => {
      const result = formatPricingResult(undefined)
      expect(result).toBe('')
    })
  })

  describe('non-finite numbers', () => {
    it('returns empty for type:usd when usd is a non-numeric string', () => {
      const result = formatPricingResult({ type: 'usd', usd: 'not-a-number' })
      expect(result).toBe('')
    })

    it('returns empty for type:usd when usd is Infinity', () => {
      const result = formatPricingResult({ type: 'usd', usd: Infinity })
      expect(result).toBe('')
    })

    it('returns empty for type:range_usd when min_usd or max_usd is NaN', () => {
      expect(
        formatPricingResult({ type: 'range_usd', min_usd: NaN, max_usd: 0.1 }),
      ).toBe('')
      expect(
        formatPricingResult({ type: 'range_usd', min_usd: 0.05, max_usd: NaN }),
      ).toBe('')
    })

    it('returns empty for type:list_usd when usd is empty or all values are non-finite', () => {
      expect(formatPricingResult({ type: 'list_usd', usd: [] })).toBe('')
      expect(
        formatPricingResult({ type: 'list_usd', usd: [NaN, 'x', null] }),
      ).toBe('')
    })

    it('drops non-finite entries from type:list_usd while keeping finite ones', () => {
      const result = formatPricingResult(
        { type: 'list_usd', usd: [0.05, NaN, 0.1] },
        { valueOnly: true },
      )
      expect(result).toBe('10.6/21.1')
    })

    it('returns empty for legacy {usd} format when usd is non-finite', () => {
      expect(formatPricingResult({ usd: NaN })).toBe('')
      expect(formatPricingResult({ usd: 'abc' })).toBe('')
    })
  })
})

// -----------------------------------------------------------------------------
// formatCreditsValue / Range / List Tests
// -----------------------------------------------------------------------------

describe('formatCreditsValue', () => {
  it('should format USD to credits', () => {
    expect(formatCreditsValue(0.05)).toBe('10.6')
    expect(formatCreditsValue(1.0)).toBe('211')
  })
})

describe('formatCreditsRangeValue', () => {
  it('should format min-max range', () => {
    expect(formatCreditsRangeValue(0.05, 0.1)).toBe('10.6-21.1')
  })

  it('should collapse when min equals max', () => {
    expect(formatCreditsRangeValue(0.05, 0.05)).toBe('10.6')
  })
})

describe('formatCreditsListValue', () => {
  it('should join values with separator', () => {
    expect(formatCreditsListValue([0.05, 0.1])).toBe('10.6/21.1')
  })

  it('should use custom separator', () => {
    expect(formatCreditsListValue([0.05, 0.1], ' | ')).toBe('10.6 | 21.1')
  })
})

// -----------------------------------------------------------------------------
// evaluateNodeDefPricing Tests
// -----------------------------------------------------------------------------

describe('evaluateNodeDefPricing', () => {
  const createMockNodeDef = (
    overrides: Partial<ComfyNodeDef> = {},
  ): ComfyNodeDef =>
    ({
      name: 'TestNode',
      display_name: 'Test Node',
      description: '',
      category: 'test',
      input: { required: {}, optional: {} },
      output: [],
      output_name: [],
      output_is_list: [],
      python_module: 'test',
      ...overrides,
    }) as ComfyNodeDef

  it('should return empty for node without price_badge', async () => {
    const nodeDef = createMockNodeDef()
    const result = await evaluateNodeDefPricing(nodeDef)
    expect(result).toBe('')
  })

  it('should evaluate static expression', async () => {
    const nodeDef = createMockNodeDef({
      name: 'StaticPriceNode',
      price_badge: {
        engine: 'jsonata',
        expr: '{"type":"usd","usd":0.05}',
        depends_on: { widgets: [], inputs: [], input_groups: [] },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    expect(result).toBe('10.6')
  })

  it('should use default value from input spec', async () => {
    const nodeDef = createMockNodeDef({
      name: 'DefaultValueNode',
      price_badge: {
        engine: 'jsonata',
        expr: '{"type":"usd","usd": widgets.count * 0.01}',
        depends_on: {
          widgets: [{ name: 'count', type: 'INT' }],
          inputs: [],
          input_groups: [],
        },
      },
      input: {
        required: {
          count: ['INT', { default: 10 }],
        },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    expect(result).toBe('21.1') // 10 * 0.01 = 0.1 USD = 21.1 credits
  })

  it('should use first option for COMBO without default', async () => {
    const nodeDef = createMockNodeDef({
      name: 'ComboNode',
      price_badge: {
        engine: 'jsonata',
        expr: '(widgets.mode = "pro") ? {"type":"usd","usd":0.10} : {"type":"usd","usd":0.05}',
        depends_on: {
          widgets: [{ name: 'mode', type: 'COMBO' }],
          inputs: [],
          input_groups: [],
        },
      },
      input: {
        required: {
          mode: [['standard', 'pro'], {}],
        },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    // First option is "standard", not "pro", so should be 0.05 USD
    expect(result).toBe('10.6')
  })

  it('does not invent a default for dynamic COMBO without input', async () => {
    const nodeDef = createMockNodeDef({
      name: 'DynamicComboNode',
      price_badge: {
        engine: 'jsonata',
        expr: `(
          $prices := {"original": 0.05, "720p": 0.03};
          {"type":"usd","usd": $lookup($prices, widgets.resolution)}
        )`,
        depends_on: {
          widgets: [{ name: 'resolution', type: 'COMBO' }],
          inputs: [],
          input_groups: [],
        },
      },
      input: {
        required: {
          // resolution widget is NOT in inputs (dynamically created)
        },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    expect(result).toBe('')
  })

  it('should handle dynamic combo with options array', async () => {
    const nodeDef = createMockNodeDef({
      name: 'DynamicOptionsNode',
      price_badge: {
        engine: 'jsonata',
        expr: '{"type":"usd","usd": widgets.model = "model_a" ? 0.05 : 0.10}',
        depends_on: {
          widgets: [{ name: 'model', type: 'COMFY_DYNAMICCOMBO_V3' }],
          inputs: [],
          input_groups: [],
        },
      },
      input: {
        required: {
          model: [
            'COMFY_DYNAMICCOMBO_V3',
            { options: [{ key: 'model_a' }, { key: 'model_b' }] },
          ],
        },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    // First option key is "model_a" = 0.05 USD
    expect(result).toBe('10.6')
  })

  it('should assume inputs disconnected in preview', async () => {
    const nodeDef = createMockNodeDef({
      name: 'InputConnectedNode',
      price_badge: {
        engine: 'jsonata',
        expr: 'inputs.image.connected ? {"type":"usd","usd":0.10} : {"type":"usd","usd":0.05}',
        depends_on: {
          widgets: [],
          inputs: ['image'],
          input_groups: [],
        },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    // In preview, inputs are assumed disconnected
    expect(result).toBe('10.6')
  })

  it('should assume inputGroups have 0 count in preview', async () => {
    const nodeDef = createMockNodeDef({
      name: 'InputGroupNode',
      price_badge: {
        engine: 'jsonata',
        expr: '{"type":"usd","usd": 0.05 + inputGroups.videos * 0.02}',
        depends_on: {
          widgets: [],
          inputs: [],
          input_groups: ['videos'],
        },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    // 0.05 + 0 * 0.02 = 0.05 USD
    expect(result).toBe('10.6')
  })

  it('should return empty on JSONata error', async () => {
    const nodeDef = createMockNodeDef({
      name: 'ErrorNode',
      price_badge: {
        engine: 'jsonata',
        expr: '$lookup(undefined, "key")',
        depends_on: { widgets: [], inputs: [], input_groups: [] },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    expect(result).toBe('')
  })

  it('should handle range_usd result', async () => {
    const nodeDef = createMockNodeDef({
      name: 'RangeNode',
      price_badge: {
        engine: 'jsonata',
        expr: '{"type":"range_usd","min_usd":0.05,"max_usd":0.10}',
        depends_on: { widgets: [], inputs: [], input_groups: [] },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    expect(result).toBe('10.6-21.1')
  })

  it('should handle approximate format in valueOnly mode', async () => {
    const nodeDef = createMockNodeDef({
      name: 'ApproximateNode',
      price_badge: {
        engine: 'jsonata',
        expr: '{"type":"usd","usd":0.05,"format":{"approximate":true}}',
        depends_on: { widgets: [], inputs: [], input_groups: [] },
      },
    })
    const result = await evaluateNodeDefPricing(nodeDef)
    expect(result).toBe('~10.6')
  })
})

describe('estimateGraphRunCost', () => {
  const apiNodeType = (name: string, badge?: PriceBadge) => {
    class ApiNodeFixture extends LGraphNode {}
    Object.assign(ApiNodeFixture, {
      nodeData: { name, api_node: true, price_badge: badge },
    })
    return ApiNodeFixture
  }

  const ossNodeType = (name: string) => {
    class OssNodeFixture extends LGraphNode {}
    Object.assign(OssNodeFixture, { nodeData: { name, api_node: false } })
    return OssNodeFixture
  }

  let nextId = 1

  const addTo = <T extends LGraphNode>(
    graph: LGraph | Subgraph,
    node: T,
    widgets: Array<{ name: string; value: string | number }> = [],
  ): T => {
    for (const { name, value } of widgets)
      node.addWidget(
        typeof value === 'number' ? 'number' : 'string',
        name,
        value,
        () => undefined,
        {},
      )
    node.id = toNodeId(nextId++)
    graph.add(node)
    return node
  }

  const graphWith = (build: (graph: LGraph) => void): LGraph => {
    const graph = new LGraph()
    build(graph)
    return graph
  }

  const usdBadge = (usd: number, format?: string) =>
    priceBadge(
      `{"type":"usd","usd":${usd}${format ? `,"format":${format}` : ''}}`,
    )

  const estimate = async (graph: LGraph) =>
    useNodePricing().estimateGraphRunCost(graph)

  const pricedByWidget = () =>
    apiNodeType(
      'Choice',
      priceBadge('{"type":"usd","usd": widgets.model = "cheap" ? 0.01 : 0.5}', [
        { name: 'model', type: 'STRING' },
      ]),
    )

  beforeEach(() => {
    nextId = 1
  })

  it('sums the per-run api nodes in the graph', async () => {
    const result = await estimate(
      graphWith((graph) => {
        addTo(graph, new (apiNodeType('A', usdBadge(0.05)))('a'))
        addTo(graph, new (apiNodeType('B', usdBadge(0.1)))('b'))
      }),
    )

    expect(result.minUsd).toBeCloseTo(0.15)
    expect(result.maxUsd).toBeCloseTo(0.15)
    expect(result.pricedCount).toBe(2)
    expect(result.coverage).toBe('complete')
    expect(result.isLowerBound).toBe(false)
  })

  it('counts two instances of the same node type twice', async () => {
    const Repeated = apiNodeType('A', usdBadge(0.05))
    const result = await estimate(
      graphWith((graph) => {
        addTo(graph, new Repeated('first'))
        addTo(graph, new Repeated('second'))
      }),
    )

    expect(result.minUsd).toBeCloseTo(0.1)
    expect(result.pricedCount).toBe(2)
  })

  it('prices each node against its own widget state', async () => {
    const Scaled = apiNodeType(
      'Scaled',
      priceBadge('{"type":"usd","usd": widgets.n * 0.01}', [
        { name: 'n', type: 'INT' },
      ]),
    )
    const result = await estimate(
      graphWith((graph) => {
        addTo(graph, new Scaled('two'), [{ name: 'n', value: 2 }])
        addTo(graph, new Scaled('five'), [{ name: 'n', value: 5 }])
      }),
    )

    expect(result.minUsd).toBeCloseTo(0.07)
    expect(result.pricedCount).toBe(2)
  })

  it('excludes a per-unit price from the total and reports it', async () => {
    const result = await estimate(
      graphWith((graph) => {
        addTo(graph, new (apiNodeType('PerRun', usdBadge(0.05)))('per-run'))
        addTo(
          graph,
          new (apiNodeType(
            'PerToken',
            usdBadge(0.002, '{"suffix":" per 1K tokens"}'),
          ))('per-token'),
        )
      }),
    )

    expect(result.minUsd).toBeCloseTo(0.05)
    expect(result.pricedCount).toBe(1)
    expect(result.coverage).toBe('partial')
    expect(result.isLowerBound).toBe(true)
    expect(result.perUnit.map((entry) => entry.nodeType)).toEqual(['PerToken'])
  })

  it('reports an api node with no price as unpriced, never as free', async () => {
    const result = await estimate(
      graphWith((graph) => {
        addTo(graph, new (apiNodeType('PerRun', usdBadge(0.05)))('per-run'))
        addTo(graph, new (apiNodeType('NoBadge'))('no-badge'))
      }),
    )

    expect(result.pricedCount).toBe(1)
    expect(result.coverage).toBe('partial')
    expect(result.isLowerBound).toBe(true)
    expect(result.unpriced.map((entry) => entry.nodeType)).toEqual(['NoBadge'])
  })

  it('reports no coverage when every api node is unpriced', async () => {
    const result = await estimate(
      graphWith((graph) => {
        addTo(graph, new (apiNodeType('NoBadge'))('no-badge'))
      }),
    )

    expect(result.coverage).toBe('none')
    expect(result.pricedCount).toBe(0)
    expect(result.unpriced).toHaveLength(1)
  })

  it('reports no figure and no exclusion for an oss-only graph', async () => {
    const result = await estimate(
      graphWith((graph) => {
        addTo(graph, new (ossNodeType('KSampler'))('ksampler'))
      }),
    )

    expect(result.pricedCount).toBe(0)
    expect(result.unpriced).toHaveLength(0)
    expect(result.perUnit).toHaveLength(0)
  })

  it('keeps a range as a range', async () => {
    const result = await estimate(
      graphWith((graph) => {
        addTo(
          graph,
          new (apiNodeType(
            'Range',
            priceBadge('{"type":"range_usd","min_usd":0.05,"max_usd":0.2}'),
          ))('range'),
        )
        addTo(graph, new (apiNodeType('PerRun', usdBadge(0.05)))('per-run'))
      }),
    )

    expect(result.minUsd).toBeCloseTo(0.1)
    expect(result.maxUsd).toBeCloseTo(0.25)
    expect(result.coverage).toBe('complete')
  })

  it('excludes a node whose expression throws', async () => {
    const result = await estimate(
      graphWith((graph) => {
        addTo(
          graph,
          new (apiNodeType('Broken', priceBadge('$lookup(undefined, "key")')))(
            'broken',
          ),
        )
        addTo(graph, new (apiNodeType('PerRun', usdBadge(0.05)))('per-run'))
      }),
    )

    expect(result.pricedCount).toBe(1)
    expect(result.minUsd).toBeCloseTo(0.05)
    expect(result.unpriced.map((entry) => entry.nodeType)).toEqual(['Broken'])
  })

  it.for([
    ['muted', LGraphEventMode.NEVER],
    ['bypassed', LGraphEventMode.BYPASS],
  ] as const)(
    'leaves a %s api node out of the total entirely',
    async ([, mode]) => {
      const result = await estimate(
        graphWith((graph) => {
          addTo(graph, new (apiNodeType('Charged', usdBadge(0.05)))('charged'))
          const skipped = addTo(
            graph,
            new (apiNodeType('Skipped', usdBadge(10)))('skipped'),
          )
          skipped.mode = mode
        }),
      )

      expect(result.minUsd).toBeCloseTo(0.05)
      expect(result.pricedCount).toBe(1)
      expect(result.coverage).toBe('complete')
      expect(result.unpriced).toHaveLength(0)
      expect(result.perUnit).toHaveLength(0)
    },
  )

  it('reports a top-level api node as unpriced when its pricing widget is fed by a link', async () => {
    const result = await estimate(
      graphWith((graph) => {
        const choice = new (pricedByWidget())('choice')
        const modelInput = choice.addInput('model', 'STRING')
        modelInput.widget = { name: 'model' }
        addTo(graph, choice, [{ name: 'model', value: 'expensive' }])

        const source = addTo(graph, new (ossNodeType('Source'))('source'))
        source.addOutput('value', 'STRING')
        source.connect(0, choice, choice.inputs.indexOf(modelInput))
      }),
    )

    expect(result.pricedCount).toBe(0)
    expect(result.coverage).toBe('none')
    expect(result.unpriced).toEqual([
      expect.objectContaining({
        nodeType: 'Choice',
        price: { basis: 'unpriced', reason: 'ambiguous' },
      }),
    ])
  })

  describe('subgraph instances', () => {
    const instanceOf = (
      graph: LGraph,
      build: (subgraph: Subgraph) => void,
      instances = 1,
    ): SubgraphNode[] => {
      const subgraph = createTestSubgraph({
        rootGraph: graph,
        inputs: [{ name: 'input', type: '*' }],
      })
      build(subgraph)
      return Array.from({ length: instances }, () => {
        const wrapper = createTestSubgraphNode(subgraph, { id: nextId++ })
        graph.add(wrapper)
        return wrapper
      })
    }

    it('counts the api nodes inside a subgraph instance', async () => {
      const result = await estimate(
        graphWith((graph) => {
          instanceOf(graph, (subgraph) => {
            addTo(subgraph, new (apiNodeType('Inner', usdBadge(0.05)))('inner'))
          })
        }),
      )

      expect(result.minUsd).toBeCloseTo(0.05)
      expect(result.pricedCount).toBe(1)
    })

    it('counts two instances of the same subgraph twice', async () => {
      const result = await estimate(
        graphWith((graph) => {
          instanceOf(
            graph,
            (subgraph) => {
              addTo(
                subgraph,
                new (apiNodeType('Inner', usdBadge(0.05)))('inner'),
              )
            },
            2,
          )
        }),
      )

      expect(result.minUsd).toBeCloseTo(0.1)
      expect(result.pricedCount).toBe(2)
    })

    it.for([
      ['muted', LGraphEventMode.NEVER],
      ['bypassed', LGraphEventMode.BYPASS],
    ] as const)(
      'leaves the api nodes inside a %s instance out of the total entirely',
      async ([, mode]) => {
        const result = await estimate(
          graphWith((graph) => {
            addTo(
              graph,
              new (apiNodeType('Charged', usdBadge(0.05)))('charged'),
            )
            const [wrapper] = instanceOf(graph, (subgraph) => {
              addTo(subgraph, new (apiNodeType('Inner', usdBadge(10)))('inner'))
            })
            wrapper.mode = mode
          }),
        )

        expect(result.minUsd).toBeCloseTo(0.05)
        expect(result.pricedCount).toBe(1)
        expect(result.coverage).toBe('complete')
      },
    )

    it('prices an inner api node from its own widget while nothing is promoted', async () => {
      const result = await estimate(
        graphWith((graph) => {
          instanceOf(graph, (subgraph) => {
            addTo(subgraph, new (pricedByWidget())('choice'), [
              { name: 'model', value: 'cheap' },
            ])
          })
        }),
      )

      expect(result.minUsd).toBeCloseTo(0.01)
      expect(result.pricedCount).toBe(1)
    })

    it('reports an inner api node whose pricing widget is promoted instead of pricing the inner default', async () => {
      const result = await estimate(
        graphWith((graph) => {
          const [wrapper] = instanceOf(graph, (subgraph) => {
            const inner = new (pricedByWidget())('choice')
            const modelInput = inner.addInput('model', 'STRING')
            modelInput.widget = { name: 'model' }
            addTo(subgraph, inner, [{ name: 'model', value: 'expensive' }])
            subgraph.inputNode.slots[0].connect(modelInput, inner)
          })
          wrapper._internalConfigureAfterSlots()
        }),
      )

      expect(result.pricedCount).toBe(0)
      expect(result.coverage).toBe('none')
      expect(result.unpriced).toEqual([
        expect.objectContaining({
          nodeType: 'Choice',
          price: { basis: 'unpriced', reason: 'ambiguous' },
        }),
      ])
    })
  })
})
