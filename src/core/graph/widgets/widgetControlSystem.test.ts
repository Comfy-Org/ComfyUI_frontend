import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { isAutomaticWidgetWrite } from '@/core/graph/widgets/automaticWidgetWrite'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

function addSeedNode(graph: LGraph | Subgraph, mode = 'increment') {
  const node = new LGraphNode('KSampler')
  graph.add(node)
  const input = node.addInput('seed', 'INT')
  const onSeedChange = vi.fn()
  const seed = node.addWidget('number', 'seed', 10, onSeedChange, {
    min: 0,
    max: 1_000_000,
    step2: 1
  })
  input.widget = { name: seed.name }
  const control = addValueControlWidget(node, seed, mode)
  seed.linkedWidgets = [control]
  return { node, seed, control, onSeedChange }
}

function queueOnce(...controls: { beforeQueued?(): unknown }[]) {
  for (const control of controls) control.beforeQueued?.()
}

function runAfterQueue(...controls: { afterQueued?(): unknown }[]) {
  for (const control of controls) control.afterQueued?.()
}

function useControlModeSetting(mode: 'before' | 'after') {
  useSettingStore().settingValues['Comfy.WidgetControlMode'] = mode
}

function promote(host: SubgraphNode, node: LGraphNode, name = 'seed') {
  const widget = node.widgets?.find((candidate) => candidate.name === name)
  if (!widget) throw new Error(`${name} is not a widget of the source node`)
  const result = promoteValueWidgetViaSubgraphInput(host, node, widget)
  if (!result.ok) throw new Error(`promotion failed: ${result.reason}`)
}

function promotedSeed(host: SubgraphNode): unknown {
  const input = host.inputs.find(({ name }) => name === 'seed')
  if (!input?.widgetId) throw new Error('seed was not promoted')
  return useWidgetValueStore().getWidget(input.widgetId)?.value
}

describe('value control queue hooks', () => {
  it('advances the controlled widget after queueing and reports the new value', () => {
    const { seed, control, onSeedChange } = addSeedNode(new LGraph())

    queueOnce(control)
    expect(seed.value).toBe(10)
    runAfterQueue(control)

    expect(seed.value).toBe(11)
    expect(onSeedChange).toHaveBeenCalledExactlyOnceWith(11)
  })

  it('advances before queueing from the second run on in before mode', () => {
    useControlModeSetting('before')
    const { seed, control } = addSeedNode(new LGraph())

    queueOnce(control)
    runAfterQueue(control)
    expect(seed.value).toBe(10)

    queueOnce(control)
    runAfterQueue(control)
    expect(seed.value).toBe(11)
  })

  it('advances on the first before-mode run of a control that already ran in after mode', () => {
    const { seed, control } = addSeedNode(new LGraph())
    queueOnce(control)
    runAfterQueue(control)
    useControlModeSetting('before')

    queueOnce(control)

    expect(seed.value).toBe(12)
  })

  it('skips the first before-mode run of a control that replaced one that already ran', () => {
    useControlModeSetting('before')
    const { node, seed, control } = addSeedNode(new LGraph())
    queueOnce(control)
    queueOnce(control)
    const replacement = addValueControlWidget(
      node,
      seed,
      'increment',
      undefined,
      'seed_control'
    )
    seed.linkedWidgets = [replacement]

    queueOnce(replacement)
    expect(seed.value).toBe(11)

    queueOnce(replacement)
    expect(seed.value).toBe(12)
  })

  it('leaves a widget that takes its value from a link', () => {
    const graph = new LGraph()
    const { node, seed, control } = addSeedNode(graph)
    const source = new LGraphNode('Int')
    graph.add(source)
    source.addOutput('INT', 'INT')
    source.connect(0, node, 0)

    runAfterQueue(control)

    expect(seed.value).toBe(10)
  })

  it('leaves a widget whose link to the control was removed', () => {
    const { seed, control } = addSeedNode(new LGraph())
    seed.linkedWidgets = undefined

    runAfterQueue(control)

    expect(seed.value).toBe(10)
  })

  it('leaves a widget whose control holds an unknown mode', () => {
    const { seed, control, onSeedChange } = addSeedNode(new LGraph())
    control.value = 'shuffle'

    runAfterQueue(control)

    expect(seed.value).toBe(10)
    expect(onSeedChange).not.toHaveBeenCalled()
  })

  it('advances the host value of a promoted widget, not the interior one', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    host.rootGraph.add(host)
    const { node, seed, control } = addSeedNode(subgraph)
    promote(host, node)
    const seen: boolean[] = []
    onTestFinished(
      onGraphIntent((event) => {
        if (event.type === 'set_widget') seen.push(isAutomaticWidgetWrite())
      })
    )

    runAfterQueue(control)

    expect(promotedSeed(host)).toBe(11)
    expect(seed.value).toBe(10)
    expect(seen).toContain(true)
    expect(seen).not.toContain(false)
  })

  it('advances each host of a subgraph once', () => {
    const subgraph = createTestSubgraph()
    const first = createTestSubgraphNode(subgraph)
    const second = createTestSubgraphNode(subgraph)
    first.rootGraph.add(first)
    second.rootGraph.add(second)
    const { node, control } = addSeedNode(subgraph)
    promote(first, node)

    runAfterQueue(control)

    expect([promotedSeed(first), promotedSeed(second)]).toEqual([11, 11])
  })

  it('skips the first before-mode run of a host added after its control ran', () => {
    useControlModeSetting('before')
    const subgraph = createTestSubgraph()
    const first = createTestSubgraphNode(subgraph)
    first.rootGraph.add(first)
    const { node, control } = addSeedNode(subgraph)
    promote(first, node)
    queueOnce(control)
    const second = createTestSubgraphNode(subgraph)
    second.rootGraph.add(second)

    queueOnce(control)
    expect([promotedSeed(first), promotedSeed(second)]).toEqual([11, 10])

    queueOnce(control)
    expect([promotedSeed(first), promotedSeed(second)]).toEqual([12, 11])
  })

  it('skips the first before-mode run of a host that already ran in after mode', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    host.rootGraph.add(host)
    const { node, control } = addSeedNode(subgraph)
    promote(host, node)
    queueOnce(control)
    runAfterQueue(control)
    useControlModeSetting('before')

    queueOnce(control)

    expect(promotedSeed(host)).toBe(11)
  })

  it('leaves a promoted widget whose source its node removed', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    host.rootGraph.add(host)
    const { node, seed, control } = addSeedNode(subgraph)
    promote(host, node)
    node.widgets?.splice(node.widgets.indexOf(seed), 1)

    runAfterQueue(control)

    expect(promotedSeed(host)).toBe(10)
  })

  it('advances a promoted widget through the control that replaced its first one', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    host.rootGraph.add(host)
    const { node, seed, control } = addSeedNode(subgraph)
    promote(host, node)
    const replacement = addValueControlWidget(
      node,
      seed,
      'increment',
      undefined,
      'seed_control'
    )
    seed.linkedWidgets = [replacement]

    runAfterQueue(control, replacement)

    expect(promotedSeed(host)).toBe(11)
  })

  it.for(['control', 'seed'] as const)(
    'advances a promoted widget whose %s was renamed',
    (renamed) => {
      const subgraph = createTestSubgraph()
      const host = createTestSubgraphNode(subgraph)
      host.rootGraph.add(host)
      const source = addSeedNode(subgraph)
      promote(host, source.node)
      source[renamed].name = `renamed_${renamed}`

      runAfterQueue(source.control)

      expect(promotedSeed(host)).toBe(11)
    }
  )

  it('advances only the outermost host through nested promotion', () => {
    const rootGraph = createTestRootGraph()
    const inner = createTestSubgraph({ rootGraph })
    const outer = createTestSubgraph({ rootGraph })
    const outerHost = createTestSubgraphNode(outer, { parentGraph: rootGraph })
    rootGraph.add(outerHost)
    const innerHost = createTestSubgraphNode(inner, { parentGraph: outer })
    outer.add(innerHost)
    const { node, control } = addSeedNode(inner)
    promote(innerHost, node)
    promote(outerHost, innerHost)

    runAfterQueue(control)

    expect([promotedSeed(outerHost), promotedSeed(innerHost)]).toEqual([11, 10])
  })

  it('leaves a promoted widget whose host input is linked', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    host.rootGraph.add(host)
    const { node, control } = addSeedNode(subgraph)
    promote(host, node)
    const source = new LGraphNode('Int')
    host.rootGraph.add(source)
    source.addOutput('INT', 'INT')
    source.connect(
      0,
      host,
      host.inputs.findIndex(({ name }) => name === 'seed')
    )

    runAfterQueue(control)

    expect(promotedSeed(host)).toBe(10)
  })

  it('reads the control mode for each host after looking up that host widget', () => {
    const subgraph = createTestSubgraph()
    const held = createTestSubgraphNode(subgraph)
    const free = createTestSubgraphNode(subgraph)
    held.rootGraph.add(held)
    free.rootGraph.add(free)
    const { node, control } = addSeedNode(subgraph)
    promote(held, node)
    function setModeOnLookup(host: SubgraphNode, mode: string) {
      const lookUp = host.getWidgetFromSlot
      host.getWidgetFromSlot = function (slot) {
        control.value = mode
        return lookUp.call(this, slot)
      }
    }
    setModeOnLookup(held, 'fixed')
    setModeOnLookup(free, 'increment')

    runAfterQueue(control)

    expect([promotedSeed(held), promotedSeed(free)]).toEqual([10, 11])
  })

  it('lets a replaced queue hook withhold a promoted value', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    host.rootGraph.add(host)
    const { node, control } = addSeedNode(subgraph)
    promote(host, node)
    const advance = control.afterQueued
    const isHeld = { value: true }
    control.afterQueued = function (options) {
      return isHeld.value ? undefined : advance?.call(this, options)
    }

    runAfterQueue(control)
    expect(promotedSeed(host)).toBe(10)

    isHeld.value = false
    runAfterQueue(control)
    expect(promotedSeed(host)).toBe(11)
  })
})
