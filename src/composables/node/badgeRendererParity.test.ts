import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { describe, expect, it } from 'vitest'
import { effectScope } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  LGraph,
  LGraphNode as LGraphNodeClass,
} from '@/lib/litegraph/src/litegraph'
import { badgeDrawObjects } from '@/lib/litegraph/src/nodeBadgeDraw'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { usePartitionedBadges } from '@/renderer/extensions/vueNodes/composables/usePartitionedBadges'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { nodeBadges } from '@/systems/badgeSystem'
import { NodeBadgeMode } from '@/types/nodeSource'

const CORE_SOURCE_BADGE = '🦊'

function setModes(mode: NodeBadgeMode) {
  useSettingStore().settingValues['Comfy.NodeBadge.NodeIdBadgeMode'] = mode
  useSettingStore().settingValues['Comfy.NodeBadge.NodeLifeCycleBadgeMode'] =
    mode
  useSettingStore().settingValues['Comfy.NodeBadge.NodeSourceBadgeMode'] = mode
}

function seedNodeDef(name: string, pythonModule: string) {
  useNodeDefStore().addNodeDef({
    name,
    display_name: name,
    category: 'test',
    python_module: pythonModule,
    description: '',
    input: {},
    output: [],
    output_is_list: [],
    output_name: [],
    output_node: false,
    experimental: true,
  })
}

function legacyBadgeText(node: LGraphNode): string {
  const badge = badgeDrawObjects(node, nodeBadges(node)).at(0)
  return badge?.text.replaceAll('[', '').replaceAll(']', '') ?? ''
}

function vueBadges(node: LGraphNode) {
  if (!node.graph) throw new Error('node is not attached to a graph')
  const nodeData: NodeState = {
    flags: node.flags,
    graphId: node.graph.id,
    id: node.id,
    inputs: node._state.inputs,
    mode: node.mode,
    outputs: node._state.outputs,
    properties: node.properties,
    title: node.title,
    type: node.type,
  }
  const scope = effectScope()
  const partitioned = scope.run(() => usePartitionedBadges(nodeData).value)
  scope.stop()
  if (!partitioned) throw new Error('partitioned badges were not computed')
  return partitioned
}

function vueBadgeText(node: LGraphNode): string {
  const partitioned = vueBadges(node)
  return partitioned.groups
    .filter((group) => group.kind === 'core' || group.kind === 'source')
    .flatMap((group) =>
      group.badges.map((badge) =>
        group.kind === 'source' ? CORE_SOURCE_BADGE : badge.text,
      ),
    )
    .join(' ')
}

describe('badge renderer parity (I2)', () => {
  function setup(
    mode: NodeBadgeMode,
    type: string,
    pythonModule: string,
  ): LGraphNode {
    setModes(mode)
    seedNodeDef(type, pythonModule)

    const graph = new LGraph()
    const node = new LGraphNodeClass(type, type)
    graph.add(node)
    useCanvasStore().currentGraph = graph
    return node
  }

  describe('custom node under ShowAll', () => {
    it('renders legacy badges in display order', () => {
      const node = setup(
        NodeBadgeMode.ShowAll,
        'CustomNode',
        'custom_nodes.my_pack',
      )

      expect(legacyBadgeText(node)).toBe('#1 BETA my_pack')
    })

    it('renders Vue badges in the same display order', () => {
      const node = setup(
        NodeBadgeMode.ShowAll,
        'CustomNode',
        'custom_nodes.my_pack',
      )

      expect(vueBadgeText(node)).toBe('#1 BETA my_pack')
    })
  })

  describe('custom node under HideBuiltIn', () => {
    it('renders legacy badges in display order', () => {
      const node = setup(
        NodeBadgeMode.HideBuiltIn,
        'CustomNode',
        'custom_nodes.my_pack',
      )

      expect(legacyBadgeText(node)).toBe('#1 BETA my_pack')
    })

    it('renders Vue badges in the same display order', () => {
      const node = setup(
        NodeBadgeMode.HideBuiltIn,
        'CustomNode',
        'custom_nodes.my_pack',
      )

      expect(vueBadgeText(node)).toBe('#1 BETA my_pack')
    })
  })

  it('agrees that None hides every badge', () => {
    const node = setup(NodeBadgeMode.None, 'CustomNode', 'custom_nodes.my_pack')

    expect(legacyBadgeText(node)).toBe('')
    expect(vueBadgeText(node)).toBe('')
  })

  describe('core node under ShowAll', () => {
    it('renders legacy badges in display order', () => {
      const node = setup(NodeBadgeMode.ShowAll, 'CoreNode', 'nodes')

      expect(legacyBadgeText(node)).toBe(`#1 BETA ${CORE_SOURCE_BADGE}`)
    })

    it('renders Vue badges in the same display order', () => {
      const node = setup(NodeBadgeMode.ShowAll, 'CoreNode', 'nodes')

      expect(vueBadgeText(node)).toBe(`#1 BETA ${CORE_SOURCE_BADGE}`)
    })
  })

  describe('Comfy Cloud mark', () => {
    const CLOUD = 'comfy_api_nodes.nodes_comfy_cloud'
    const OTHER_PARTNER = 'comfy_api_nodes.nodes_kling'

    it('Vue marks Comfy Cloud and leaves the other partner node unmarked', () => {
      const cloud = setup(NodeBadgeMode.ShowAll, 'CloudNode', CLOUD)
      expect(vueBadges(cloud).groups).toContainEqual({
        kind: 'source',
        badges: [
          {
            text: '',
            cssIcon: 'icon-[comfy--comfy-c] size-3 text-brand-yellow',
          },
        ],
      })

      const partner = setup(NodeBadgeMode.ShowAll, 'KlingNode', OTHER_PARTNER)
      expect(vueBadges(partner).groups).not.toContainEqual({
        kind: 'source',
        badges: [
          {
            text: '',
            cssIcon: 'icon-[comfy--comfy-c] size-3 text-brand-yellow',
          },
        ],
      })
    })
  })

  describe('core node under HideBuiltIn (#15567)', () => {
    it('hides built-in legacy badges', () => {
      const node = setup(NodeBadgeMode.HideBuiltIn, 'CoreNode', 'nodes')

      expect(legacyBadgeText(node)).toBe('')
    })

    it('hides built-in Vue badges', () => {
      const node = setup(NodeBadgeMode.HideBuiltIn, 'CoreNode', 'nodes')

      expect(vueBadgeText(node)).toBe('')
    })
  })
})
