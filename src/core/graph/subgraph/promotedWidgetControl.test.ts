import { IS_CONTROL_WIDGET } from '@comfyorg/graph-model/controlWidgetMarker'
import { onGraphIntent } from '@comfyorg/graph-state/graphIntents'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import { LGraphNode } from '@comfyorg/litegraph/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import type { SubgraphNode } from '@comfyorg/litegraph/subgraph/SubgraphNode'
import { describe, expect, it, onTestFinished } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { isAutomaticWidgetWrite } from '@/core/graph/widgets/automaticWidgetWrite'

import { applyPromotedWidgetControl } from './promotedWidgetControl'

class SeedNode extends LGraphNode {
  constructor(controlMode: string) {
    super('SeedNode')
    const input = this.addInput('seed', 'INT')
    input.widget = { name: 'seed' }

    const seed = this.addWidget('number', 'seed', 1, () => {}, {
      min: 0,
      max: 1_000_000,
      step2: 1,
    })
    const control = this.addWidget(
      'combo',
      'control_after_generate',
      controlMode,
      () => {},
      { values: ['fixed', 'increment', 'decrement', 'randomize'] },
    )
    control[IS_CONTROL_WIDGET] = true
    control.beforeQueued = () => {}
    control.afterQueued = () => {}
    seed.linkedWidgets = [control]
  }
}

function promotedSeedValue(host: SubgraphNode): unknown {
  const input = host.inputs.find((input) => input.name === 'seed')
  if (!input?.widgetId) throw new Error('seed was not promoted')
  return useWidgetValueStore().getWidget(input.widgetId)?.value
}

function createPromotedSeedHost(controlMode: string): SubgraphNode {
  const subgraph = createTestSubgraph()
  const seedNode = new SeedNode(controlMode)
  subgraph.add(seedNode)
  const host = createTestSubgraphNode(subgraph)
  const seedWidget = seedNode.widgets!.find((w) => w.name === 'seed')!
  const result = promoteValueWidgetViaSubgraphInput(host, seedNode, seedWidget)
  if (!result.ok) throw new Error(`promotion failed: ${result.reason}`)
  return host
}

describe('applyPromotedWidgetControl', () => {
  it('increments the host-owned value of a promoted seed after queueing', () => {
    const host = createPromotedSeedHost('increment')
    expect(promotedSeedValue(host)).toBe(1)

    applyPromotedWidgetControl(host, 'afterQueued')

    expect(promotedSeedValue(host)).toBe(2)
  })

  it('writes the promoted value as an automatic widget write', () => {
    const host = createPromotedSeedHost('increment')
    const seen: boolean[] = []
    onTestFinished(
      onGraphIntent((event) => {
        if (event.type === 'set_widget') seen.push(isAutomaticWidgetWrite())
      }),
    )

    applyPromotedWidgetControl(host, 'afterQueued')

    expect(promotedSeedValue(host)).toBe(2)
    expect(seen).toContain(true)
    expect(seen).not.toContain(false)
  })

  it('leaves the value unchanged when the control mode is fixed', () => {
    const host = createPromotedSeedHost('fixed')

    applyPromotedWidgetControl(host, 'afterQueued')

    expect(promotedSeedValue(host)).toBe(1)
  })

  it('does not run control on a host input fed by an external link', () => {
    const host = createPromotedSeedHost('increment')
    const seedInput = host.inputs.find((input) => input.name === 'seed')!
    const source = new LGraphNode('Source')
    source.addOutput('out', 'INT')
    host.graph!.add(source)
    source.connect(0, host, host.inputs.indexOf(seedInput))

    applyPromotedWidgetControl(host, 'afterQueued')

    expect(promotedSeedValue(host)).toBe(1)
  })
})
