import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import { toLinkId } from '@comfyorg/graph-model/linkId'
import { UNASSIGNED_NODE_ID, toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { fromAny } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import {
  appendQuarantine,
  flushProxyWidgetMigration,
  makeQuarantineEntry,
} from '@/core/graph/subgraph/migration/proxyWidgetMigration'
import { reorderSubgraphInputsByName } from '@/core/graph/subgraph/promotionUtils'
import { IS_CONTROL_WIDGET } from '@/core/graph/widgets/controlWidgetMarker'
import type { SerializedProxyWidgetTuple } from '@/core/schemas/promotionSchema'
import { restoreFloatingLinks } from '@/lib/litegraph/src/configureGraphPhases'
import type {
  ExportedSubgraphInstance,
  INodeInputSlot,
  ISlotType,
  LGraph,
  LGraphCanvas,
  Subgraph,
  TWidgetType,
} from '@/lib/litegraph/src/litegraph'
import {
  LegacyWidget,
  LGraphNode,
  LLink,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import {
  hideInput,
  isInputHidden,
  showInput,
} from '@/lib/litegraph/src/subgraph/hiddenInputsProperty'
import { NumberWidget } from '@/lib/litegraph/src/widgets/NumberWidget'
import { createPromotedMultilineWidget } from '@/renderer/extensions/vueNodes/widgets/utils/multilineTextarea'
import {
  registerDomWidgets,
  unregisterDomWidgets,
} from '@/scripts/rootGraphDomWidgets'
import { useDomWidgetStore } from '@/stores/domWidgetStore'
import {
  getPreviewExposureHostLocator,
  usePreviewExposureStore,
} from '@/stores/previewExposureStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { isWidgetVisibleOnSurface } from '@/types/widgetVisibility'
import { graphToPrompt } from '@/utils/executionUtil'

import {
  createEventCapture,
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
  registerTestSubgraphNodeTypes,
  resetSubgraphFixtureState,
} from './__fixtures__/subgraphHelpers'

vi.mock(import('@/services/litegraphService'))

setFlagsFromString('--expose-gc')
const forceGc = runInNewContext('gc') as () => void

async function collectGarbage(): Promise<void> {
  vi.clearAllMocks()
  const canary = new WeakRef({})
  await new Promise((resolve) => setTimeout(resolve, 0))
  forceGc()
  if (canary.deref()) throw new Error('garbage collection did not run')
}

function createNodeWithWidget(
  title: string,
  widgetType: TWidgetType = 'number',
  widgetValue: WidgetValue = 42,
  slotType: ISlotType = 'number',
  tooltip?: string,
) {
  const node = new LGraphNode(title)
  const input = node.addInput('value', slotType)
  node.addOutput('out', slotType)

  const widget: LegacyWidget = new LegacyWidget({
    name: 'widget',
    type: widgetType,
    value: widgetValue,
    y: 0,
    options: widgetType === 'number' ? { min: 0, max: 100, step: 1 } : {},
    node,
    tooltip,
  })
  node.widgets = [widget]
  input.widget = { name: widget.name }

  return { node, widget, input }
}

function setupPromotedWidget(
  subgraph: Subgraph,
  node: LGraphNode,
  slotIndex = 0,
) {
  subgraph.add(node)
  subgraph.inputNode.slots[slotIndex].connect(node.inputs[slotIndex], node)
  return createTestSubgraphNode(subgraph)
}

function promotedInputs(node: {
  inputs: Array<{ widgetId?: WidgetId; name: string }>
}) {
  return node.inputs.filter(
    (input): input is { widgetId: WidgetId; name: string } =>
      Boolean(input.widgetId),
  )
}

function promotedWidgetStates(node: {
  inputs: Array<{ widgetId?: WidgetId; name: string }>
}) {
  return promotedInputs(node).map((input) => {
    const state = useWidgetValueStore().getWidget(input.widgetId)
    if (!state) throw new Error(`Missing widget state ${input.widgetId}`)
    return state
  })
}

function promotedWidgetStateByName(
  node: { inputs: Array<{ widgetId?: WidgetId; name: string }> },
  name: string,
) {
  const input = node.inputs.find((input) => input.name === name)
  if (!input?.widgetId) throw new Error(`Missing promoted input ${name}`)
  const state = useWidgetValueStore().getWidget(input.widgetId)
  if (!state) throw new Error(`Missing widget state ${input.widgetId}`)
  return state
}

function writePromotedWidgetValue(
  node: { inputs: Array<{ widgetId?: WidgetId; name: string }> },
  index: number,
  value: WidgetState['value'],
) {
  const input = promotedInputs(node)[index]
  useWidgetValueStore().setValue(input.widgetId, value)
}

beforeEach(() => {
  resetSubgraphFixtureState()
})

describe('Hide input', () => {
  function createTextSubgraph(targetCount = 1) {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'value', type: 'STRING' }],
    })
    const targets = Array.from({ length: targetCount }, (_, index) => {
      const node = new LGraphNode(`Text source ${index}`)
      node.comfyClass = 'TextSource'
      node.serialize_widgets = true
      subgraph.add(node)
      const input = node.addInput('value', 'STRING')
      const widget = node.addWidget('text', 'value', 'default-19', () => {})
      input.widget = { name: widget.name }
      subgraph.inputNode.slots[0].connect(input, node)
      return { node, widget }
    })
    return { subgraph, targets }
  }

  function addHost(subgraph: Subgraph, value: string) {
    const host = createTestSubgraphNode(subgraph)
    host.comfyClass = 'Subgraph'
    subgraph.rootGraph.add(host)
    const hostInput = host.inputs[0]
    assert.exists(hostInput.widgetId)
    useWidgetValueStore().setValue(hostInput.widgetId, value)
    return { host, hostInput, hostWidgetId: hostInput.widgetId }
  }

  function hostSurfaces(id: WidgetId) {
    return useWidgetValueStore().getWidgetVisibility(id)?.surfaces
  }

  async function promptInputs(graph: Subgraph['rootGraph']) {
    const prompt = await graphToPrompt(graph)
    return Object.fromEntries(
      Object.entries(prompt.output).map(([id, node]) => [id, node.inputs]),
    )
  }

  it('hides the host widget without changing its stored tiers or the prompt', async () => {
    const { subgraph } = createTextSubgraph(2)
    const a = addHost(subgraph, 'edited-73')
    const b = addHost(subgraph, 'edited-91')
    const before = await promptInputs(subgraph.rootGraph)
    expect(Object.values(before).map((inputs) => inputs.value)).toEqual([
      'edited-73',
      'edited-73',
      'edited-91',
      'edited-91',
    ])

    hideInput(a.host, 'value')

    expect(isInputHidden(a.host, 'value')).toBe(true)
    expect(isInputHidden(b.host, 'value')).toBe(false)
    expect(hostSurfaces(a.hostWidgetId)).toEqual({
      canvas: 'shown',
      vueNode: 'shown',
      panel: 'shown',
    })
    expect(a.host.inputs[0].widgetId).toBe(a.hostWidgetId)
    expect(subgraph.inputs[0].linkIds).toHaveLength(2)
    expect(await promptInputs(subgraph.rootGraph)).toEqual(before)

    showInput(a.host, 'value')

    expect(await promptInputs(subgraph.rootGraph)).toEqual(before)
  })

  it('keeps upstream cables on the hidden and the sibling instance', async () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const b = addHost(subgraph, 'edited-91')
    const upstream = new LGraphNode('Upstream text')
    upstream.comfyClass = 'UpstreamText'
    upstream.addOutput('text', 'STRING')
    subgraph.rootGraph.add(upstream)
    upstream.connect(0, a.host, 0)
    upstream.connect(0, b.host, 0)
    const before = await promptInputs(subgraph.rootGraph)
    expect(Object.values(before).filter((inputs) => 'value' in inputs)).toEqual(
      [
        { value: [String(upstream.id), 0] },
        { value: [String(upstream.id), 0] },
      ],
    )

    hideInput(a.host, 'value')

    expect(a.host.isInputConnected(0)).toBe(true)
    expect(b.host.isInputConnected(0)).toBe(true)
    expect(await promptInputs(subgraph.rootGraph)).toEqual(before)

    showInput(a.host, 'value')
    expect(await promptInputs(subgraph.rootGraph)).toEqual(before)
  })

  it('reports a hidden promoted widget and row as invisible to legacy canvas, whatever Show Advanced says', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const hostWidget = a.hostInput._widget
    assert.exists(hostWidget)
    expect(a.host.isWidgetVisible(hostWidget)).toBe(true)

    hideInput(a.host, 'value')

    expect(a.host.isWidgetVisible(hostWidget)).toBe(false)
    expect(a.host.isWidgetRowVisible(hostWidget)).toBe(false)
    expect(a.host.getLayoutWidgets()).not.toContain(hostWidget)

    a.host.showAdvanced = true
    expect(a.host.isWidgetVisible(hostWidget)).toBe(false)
    a.host.showAdvanced = false

    showInput(a.host, 'value')
    expect(a.host.isWidgetVisible(hostWidget)).toBe(true)
  })

  it('does not hide an extension widget added beside a hidden promoted input', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const hostWidget = a.hostInput._widget
    assert.exists(hostWidget)
    const extensionWidget = a.host.addCustomWidget(
      fromAny<IBaseWidget, unknown>({
        name: 'value',
        type: 'text',
        value: 'extension',
        options: {},
      }),
    )

    expect(a.host.isWidgetVisible(hostWidget)).toBe(true)
    expect(a.host.isWidgetVisible(extensionWidget)).toBe(true)

    hideInput(a.host, 'value')

    expect(a.host.isWidgetVisible(hostWidget)).toBe(false)
    expect(a.host.isWidgetVisible(extensionWidget)).toBe(true)
    expect(a.host.isWidgetRowVisible(extensionWidget)).toBe(true)
  })

  it('saves hidden inputs per instance and restores them on load', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const b = addHost(subgraph, 'edited-91')
    hideInput(a.host, 'value')

    const savedA = a.host.serialize()
    const savedB = b.host.serialize()
    expect(savedA.properties?.hiddenInputs).toEqual(['value'])
    expect(savedB.properties).not.toHaveProperty('hiddenInputs')
    expect(savedA.widgets_values).toEqual(['edited-73'])

    const reloaded = createTestSubgraphNode(subgraph)
    reloaded.configure(
      fromAny<ExportedSubgraphInstance, unknown>({
        ...savedA,
        id: reloaded.id,
        type: subgraph.id,
      }),
    )
    subgraph.rootGraph.add(reloaded)

    expect(isInputHidden(reloaded, 'value')).toBe(true)
    expect(reloaded.properties).not.toHaveProperty('hiddenInputs')
    const reloadedId = reloaded.inputs[0].widgetId
    assert.exists(reloadedId)
    const reloadedWidget = reloaded.inputs[0]._widget
    assert.exists(reloadedWidget)
    expect(reloaded.isWidgetVisible(reloadedWidget)).toBe(false)
    expect(reloaded.serialize().properties?.hiddenInputs).toEqual(['value'])

    showInput(reloaded, 'value')

    expect(reloaded.isWidgetVisible(reloadedWidget)).toBe(true)
    expect(reloadedWidget.value).toBe('edited-73')
  })

  it('updates the live promoted control when the persisted property changes', () => {
    const { subgraph } = createTextSubgraph()
    const { host, hostInput } = addHost(subgraph, 'edited-73')
    const widget = hostInput._widget
    assert.exists(widget)

    host.setProperty('hiddenInputs', ['value'])

    expect(host.isWidgetVisible(widget)).toBe(false)
    expect(host.properties).not.toHaveProperty('hiddenInputs')
    host.setProperty('hiddenInputs', [])
    expect(host.isWidgetVisible(widget)).toBe(true)
  })

  it('forgets a hidden input when its promotion is demoted', async () => {
    const { subgraph, targets } = createTextSubgraph()
    const { host } = addHost(subgraph, 'edited-73')
    hideInput(host, 'value')

    subgraph.inputNode.slots[0].disconnect()
    await Promise.resolve()

    expect(isInputHidden(host, 'value')).toBe(false)
    expect(host.serialize().properties).not.toHaveProperty('hiddenInputs')

    const input = targets[0].node.inputs[0]
    subgraph.inputNode.slots[0].connect(input, targets[0].node)
    const widget = host.inputs[0]._widget
    assert.exists(widget)
    expect(host.isWidgetVisible(widget)).toBe(true)
  })

  it('does not hide a new socket that reuses a name missing at load', () => {
    const { subgraph } = createTextSubgraph()
    const { host } = addHost(subgraph, 'edited-73')
    const saved = host.serialize()
    host.configure({
      ...saved,
      type: subgraph.id,
      properties: { ...saved.properties, hiddenInputs: ['later'] },
    })

    subgraph.addInput('later', 'STRING')

    expect(isInputHidden(host, 'later')).toBe(false)
  })

  it('hides an author-advanced input with Show Advanced on, and Show returns it to advanced', () => {
    const { subgraph, targets } = createTextSubgraph()
    targets[0].widget.options.advanced = true
    targets[0].widget.advanced = true
    const a = addHost(subgraph, 'edited-73')
    const hostWidget = a.hostInput._widget
    assert.exists(hostWidget)
    expect(hostSurfaces(a.hostWidgetId)?.canvas).toBe('advanced')
    a.host.showAdvanced = true
    expect(a.host.isWidgetVisible(hostWidget)).toBe(true)

    hideInput(a.host, 'value')
    expect(a.host.isWidgetVisible(hostWidget)).toBe(false)
    expect(a.host.hasAdvancedWidgets()).toBe(false)

    showInput(a.host, 'value')
    expect(a.host.isWidgetVisible(hostWidget)).toBe(true)
    a.host.showAdvanced = false
    expect(a.host.isWidgetVisible(hostWidget)).toBe(false)
    expect(hostSurfaces(a.hostWidgetId)?.canvas).toBe('advanced')
  })

  it('keeps a Hide when an extension writes hidden = false on the host widget', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const hostWidget = a.hostInput._widget
    assert.exists(hostWidget)
    hideInput(a.host, 'value')

    useWidgetValueStore().updateOptions(a.hostWidgetId, { hidden: false })

    expect(isInputHidden(a.host, 'value')).toBe(true)
    expect(a.host.isWidgetVisible(hostWidget)).toBe(false)
  })

  it('keeps a Hide on a pasted copy', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    hideInput(a.host, 'value')

    const copy = createTestSubgraphNode(subgraph, { id: UNASSIGNED_NODE_ID })
    copy.configure(
      fromAny<ExportedSubgraphInstance, unknown>({
        ...a.host.serialize(),
        id: UNASSIGNED_NODE_ID,
        type: subgraph.id,
      }),
    )
    expect(copy.inputs[0].widgetId).toBeUndefined()
    subgraph.rootGraph.add(copy)

    expect(isInputHidden(copy, 'value')).toBe(true)
    expect(isInputHidden(a.host, 'value')).toBe(true)
  })

  it('clears a Hide in the same tick when the slot is rewired to another interior widget', () => {
    const { subgraph, targets } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    hideInput(a.host, 'value')
    const other = new LGraphNode('Other text source')
    subgraph.add(other)
    const otherInput = other.addInput('value', 'STRING')
    const otherWidget = other.addWidget('text', 'value', 'other', () => {})
    otherInput.widget = { name: otherWidget.name }

    targets[0].node.disconnectInput(0, true)
    subgraph.inputNode.slots[0].connect(otherInput, other)

    expect(a.host.inputs[0].widgetId).toBeDefined()
    expect(isInputHidden(a.host, 'value')).toBe(false)
  })

  it('keeps a Hide when a second interior input is linked to the hidden input', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const widgetIdBefore = a.host.inputs[0].widgetId
    hideInput(a.host, 'value')
    const socketNode = new LGraphNode('Socket sink')
    subgraph.add(socketNode)
    const socketInput = socketNode.addInput('text', 'STRING')

    subgraph.inputNode.slots[0].connect(socketInput, socketNode)

    expect(subgraph.inputs[0].linkIds).toHaveLength(2)
    expect(a.host.inputs[0].widgetId).toBe(widgetIdBefore)
    expect(isInputHidden(a.host, 'value')).toBe(true)
  })

  it('keeps a Hide when the host widget is re-registered with another type', () => {
    const { subgraph, targets } = createTextSubgraph(2)
    const a = addHost(subgraph, 'edited-73')
    hideInput(a.host, 'value')
    expect(promotedWidgetStateByName(a.host, 'value').type).toBe('text')
    targets[1].widget.type = 'customtext'

    targets[0].node.disconnectInput(0, true)

    expect(promotedWidgetStateByName(a.host, 'value').type).toBe('customtext')
    expect(isInputHidden(a.host, 'value')).toBe(true)
  })

  it('keeps a Hide when one of two fanout links is removed', () => {
    const { subgraph, targets } = createTextSubgraph(2)
    const a = addHost(subgraph, 'edited-73')
    hideInput(a.host, 'value')

    targets[1].node.disconnectInput(0, true)

    expect(subgraph.inputs[0].linkIds).toHaveLength(1)
    expect(a.host.inputs[0].widgetId).toBeDefined()
    expect(isInputHidden(a.host, 'value')).toBe(true)
  })

  it('stops hit-testing the slot of a hidden input on the legacy canvas', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    a.host.arrange()
    const slotPos = a.host.getInputPos(0)
    expect(a.host.getInputOnPos(slotPos)).toBe(a.host.inputs[0])

    hideInput(a.host, 'value')
    a.host.arrange()

    expect(a.host.getInputOnPos(slotPos)).toBeUndefined()
    expect(a.host.getSlotInPosition(slotPos[0], slotPos[1])).toBeNull()

    showInput(a.host, 'value')
    a.host.arrange()
    expect(a.host.getInputOnPos(a.host.getInputPos(0))).toBe(a.host.inputs[0])
  })

  function promoteTextInput(subgraph: Subgraph, name: string) {
    const node = new LGraphNode(`Text ${name}`)
    node.comfyClass = 'TextSource'
    node.serialize_widgets = true
    subgraph.add(node)
    const input = node.addInput('value', 'STRING')
    const widget = node.addWidget('text', 'value', name, () => {})
    input.widget = { name: widget.name }
    const slot = subgraph.inputNode.slots.find((s) => s.name === name)
    assert.exists(slot)
    slot.connect(input, node)
  }

  function createTwoInputHost() {
    const subgraph = createTestSubgraph({
      inputs: [
        { name: 'first', type: 'STRING' },
        { name: 'second', type: 'STRING' },
      ],
    })
    promoteTextInput(subgraph, 'first')
    promoteTextInput(subgraph, 'second')
    const host = createTestSubgraphNode(subgraph)
    host.comfyClass = 'Subgraph'
    subgraph.rootGraph.add(host)
    return host
  }

  it('keeps hit-testing a visible input after a hidden one', () => {
    const host = createTwoInputHost()
    const hidden = host.inputs.find((input) => input.name === 'first')
    const visible = host.inputs.find((input) => input.name === 'second')
    assert.exists(hidden)
    assert.exists(visible)

    expect(hideInput(host, hidden.name)).toBe(true)
    host.arrange()

    const pos = host.getInputPos(host.inputs.indexOf(visible))
    expect(host.getInputOnPos(pos)).toBe(visible)
    expect(host.getSlotInPosition(pos[0], pos[1])?.input).toBe(visible)
  })

  it('refuses to hide an input fed by an upstream cable', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const upstream = new LGraphNode('Upstream text')
    upstream.addOutput('text', 'STRING')
    subgraph.rootGraph.add(upstream)
    upstream.connect(0, a.host, 0)

    expect(hideInput(a.host, 'value')).toBe(false)
    expect(isInputHidden(a.host, 'value')).toBe(false)
    expect(a.host.serialize().properties).not.toHaveProperty('hiddenInputs')
  })

  it('refuses to hide an input with a floating cable', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    subgraph.rootGraph.addFloatingLink(
      new LLink(toLinkId(-1), 'STRING', UNASSIGNED_NODE_ID, -1, a.host.id, 0),
    )

    expect(hideInput(a.host, 'value')).toBe(false)
    expect(isInputHidden(a.host, 'value')).toBe(false)
  })

  it('reports whether Hide and Show changed anything', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')

    expect(showInput(a.host, 'value')).toBe(false)
    expect(hideInput(a.host, 'value')).toBe(true)
    expect(hideInput(a.host, 'value')).toBe(false)
    expect(hideInput(a.host, 'missing')).toBe(false)
    expect(showInput(a.host, 'value')).toBe(true)
  })

  it('clears Hide when a hidden input later gets an upstream cable', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const hostWidget = a.hostInput._widget
    assert.exists(hostWidget)
    hideInput(a.host, 'value')
    expect(a.host.isWidgetRowVisible(hostWidget)).toBe(false)
    const upstream = new LGraphNode('Upstream text')
    upstream.addOutput('text', 'STRING')
    subgraph.rootGraph.add(upstream)

    upstream.connect(0, a.host, 0)

    expect(isInputHidden(a.host, 'value')).toBe(false)
    expect(a.host.isWidgetRowVisible(hostWidget)).toBe(true)
  })

  function connectThroughReroute(subgraph: Subgraph, host: SubgraphNode) {
    const upstream = new LGraphNode('Upstream text')
    upstream.addOutput('text', 'STRING')
    subgraph.rootGraph.add(upstream)
    const link = upstream.connect(0, host, 0)
    assert.exists(link)
    subgraph.rootGraph.createReroute([50, 50], link)
    return upstream
  }

  it('keeps the endpoint of a cable left floating on a once-hidden input', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    hideInput(a.host, 'value')
    const upstream = connectThroughReroute(subgraph, a.host)

    upstream.disconnectOutput(0)
    a.host.arrange()

    expect(
      slotFloatingLinks(subgraph.rootGraph, 'input', a.host.id, 0),
    ).toHaveLength(1)
    expect(isInputHidden(a.host, 'value')).toBe(false)
    expect(a.host.getInputOnPos(a.host.getInputPos(0))).toBe(a.hostInput)
  })

  it('does not apply a saved Hide to an input with a floating cable', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    connectThroughReroute(subgraph, a.host).disconnectOutput(0)

    a.host.setProperty('hiddenInputs', ['value'])

    expect(isInputHidden(a.host, 'value')).toBe(false)
  })

  it('clears Hide when a floating cable is added to a hidden input', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    hideInput(a.host, 'value')

    a.host.connectFloatingReroute([50, 50], a.hostInput)

    expect(isInputHidden(a.host, 'value')).toBe(false)
  })

  it('clears a loaded Hide when the floating cable is restored after it', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    a.host.connectFloatingReroute([50, 50], a.hostInput)
    const { floatingLinks } = subgraph.rootGraph.serialize()
    assert.exists(floatingLinks?.[0])
    subgraph.rootGraph.removeFloatingLink(
      [...subgraph.rootGraph.floatingLinks.values()][0],
    )
    a.host.setProperty('hiddenInputs', ['value'])
    expect(isInputHidden(a.host, 'value')).toBe(true)

    restoreFloatingLinks(subgraph.rootGraph, floatingLinks, new Map())

    expect(
      slotFloatingLinks(subgraph.rootGraph, 'input', a.host.id, 0),
    ).toHaveLength(1)
    expect(isInputHidden(a.host, 'value')).toBe(false)
  })

  it('loads and saves Hide with the same filter: only promoted widget inputs', () => {
    const subgraph = createTestSubgraph({
      inputs: [
        { name: 'value', type: 'STRING' },
        { name: 'image', type: 'IMAGE' },
      ],
    })
    const node = new LGraphNode('Mixed')
    subgraph.add(node)
    const valueInput = node.addInput('value', 'STRING')
    const valueWidget = node.addWidget('text', 'value', '', () => {})
    valueInput.widget = { name: valueWidget.name }
    const imageInput = node.addInput('image', 'IMAGE')
    subgraph.inputNode.slots[0].connect(valueInput, node)
    subgraph.inputNode.slots[1].connect(imageInput, node)
    const host = createTestSubgraphNode(subgraph)
    subgraph.rootGraph.add(host)
    const saved = host.serialize()

    host.configure(
      fromAny<ExportedSubgraphInstance, unknown>({
        ...saved,
        type: subgraph.id,
        properties: {
          ...saved.properties,
          hiddenInputs: ['value', 'image', 'missing'],
        },
      }),
    )

    expect(isInputHidden(host, 'value')).toBe(true)
    expect(isInputHidden(host, 'image')).toBe(false)
    expect(host.serialize().properties?.hiddenInputs).toEqual(['value'])
  })

  it('reloads without a Hide when the saved node has none', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    const saved = a.host.serialize()
    hideInput(a.host, 'value')

    a.host.configure(
      fromAny<ExportedSubgraphInstance, unknown>({
        ...saved,
        type: subgraph.id,
      }),
    )

    expect(isInputHidden(a.host, 'value')).toBe(false)
  })

  it('keeps a host policy written while hidden after Show', () => {
    const { subgraph } = createTextSubgraph()
    const a = addHost(subgraph, 'edited-73')
    hideInput(a.host, 'value')
    expect(
      useWidgetValueStore().updateOptions(a.hostWidgetId, {
        hideInPanel: true,
      }),
    ).toBe(true)

    showInput(a.host, 'value')

    expect(hostSurfaces(a.hostWidgetId)?.panel).toBe('never')
    expect(hostSurfaces(a.hostWidgetId)?.vueNode).toBe('shown')
  })
})

describe('SubgraphWidgetPromotion', () => {
  describe('Widget Promotion Functionality', () => {
    it('should promote widgets when connecting node to subgraph input', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })

      const { node } = createNodeWithWidget('Test Node')
      const subgraphNode = setupPromotedWidget(subgraph, node)

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(promotedWidgetStateByName(subgraphNode, 'value')).toMatchObject({
        type: 'number',
        value: 42,
      })
    })

    it('does not persist source connection suppression on the promoted widget', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })
      const { node, widget } = createNodeWithWidget('Test Node')

      const subgraphNode = setupPromotedWidget(subgraph, node)
      const input = promotedInputs(subgraphNode).at(0)
      assert.exists(input, 'Missing promoted input')

      expect(widget.visibility.suppression.byConnection).toBe(true)
      expect(useWidgetValueStore().getWidgetVisibility(input.widgetId)).toEqual(
        {
          surfaces: { canvas: 'shown', vueNode: 'shown', panel: 'shown' },
          suppression: {
            byExtension: false,
            byConnection: false,
            byUser: false,
          },
        },
      )
    })

    it('preserves extension-owned visible state without promoting connection suppression', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })
      const { node, widget } = createNodeWithWidget('Test Node')
      widget.options.hidden = false

      const subgraphNode = setupPromotedWidget(subgraph, node)
      const input = promotedInputs(subgraphNode).at(0)
      assert.exists(input, 'Missing promoted input')
      const promotedWidget = promotedWidgetStateByName(subgraphNode, 'value')

      expect(widget.visibility.suppression.byConnection).toBe(true)
      expect(useWidgetValueStore().getWidgetVisibility(input.widgetId)).toEqual(
        {
          surfaces: { canvas: 'shown', vueNode: 'shown', panel: 'shown' },
          suppression: {
            byExtension: false,
            byConnection: false,
            byUser: false,
          },
        },
      )
      expect(promotedWidget.options.hidden).toBe(false)
    })

    it('resolves nested promoted widgets before the inner host input is hydrated', () => {
      const innerSubgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })
      const { node: leaf } = createNodeWithWidget('Leaf')
      innerSubgraph.add(leaf)
      innerSubgraph.inputNode.slots[0].connect(leaf.inputs[0], leaf)
      const innerNode = createTestSubgraphNode(innerSubgraph)
      innerNode._internalConfigureAfterSlots()
      innerNode.inputs[0].widgetId = undefined

      const outerSubgraph = createTestSubgraph({
        inputs: [{ name: 'outer_value', type: 'number' }],
      })
      outerSubgraph.add(innerNode)
      outerSubgraph.inputNode.slots[0].connect(innerNode.inputs[0], innerNode)

      const outerNode = createTestSubgraphNode(outerSubgraph)
      outerNode._internalConfigureAfterSlots()

      expect(promotedWidgetStateByName(outerNode, 'outer_value')).toMatchObject(
        {
          type: 'number',
          value: 42,
        },
      )
    })

    it('preserves the host value when its source is converted to a nested subgraph', async () => {
      const rootGraph = createTestRootGraph()
      const subgraph = createTestSubgraph({
        rootGraph,
        inputs: [{ name: 'value', type: 'STRING' }],
      })
      const sourceType = 'test/nested-conversion-source'

      class SourceNode extends LGraphNode {
        constructor() {
          super('Source')
          const input = this.addInput('value', 'STRING')
          input.widget = { name: 'value' }
          this.addWidget('text', 'value', 'source value', () => {})
        }
      }
      LiteGraph.registerNodeType(sourceType, SourceNode)
      registerTestSubgraphNodeTypes(rootGraph)

      const source = LiteGraph.createNode(sourceType)
      assert.exists(source, 'Failed to create source node')
      subgraph.add(source)
      const link = subgraph.inputNode.slots[0].connect(source.inputs[0], source)
      assert.exists(link, 'Failed to connect promoted input')

      const host = createTestSubgraphNode(subgraph)
      rootGraph.add(host)
      writePromotedWidgetValue(host, 0, 'host value')

      subgraph.convertToSubgraph(new Set([source]))
      await Promise.resolve()

      expect(promotedWidgetStateByName(host, 'value').value).toBe('host value')
    })

    it('should promote all widget types', () => {
      const subgraph = createTestSubgraph({
        inputs: [
          { name: 'numberInput', type: 'number' },
          { name: 'stringInput', type: 'string' },
          { name: 'toggleInput', type: 'boolean' },
        ],
      })
      const slots = [...subgraph.inputNode.slots]

      // Create nodes with different widget types
      const { node: numberNode } = createNodeWithWidget(
        'Number Node',
        'number',
        100,
      )
      const { node: stringNode } = createNodeWithWidget(
        'String Node',
        'string',
        'test',
        'string',
      )
      const { node: toggleNode } = createNodeWithWidget(
        'Toggle Node',
        'toggle',
        true,
        'boolean',
      )

      // Setup all nodes
      subgraph.add(numberNode)
      subgraph.add(stringNode)
      subgraph.add(toggleNode)

      slots[0].connect(numberNode.inputs[0], numberNode)
      slots[1].connect(stringNode.inputs[0], stringNode)
      slots[2].connect(toggleNode.inputs[0], toggleNode)

      const subgraphNode = createTestSubgraphNode(subgraph)

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(
        promotedWidgetStates(subgraphNode).map((state) => state.value),
      ).toEqual([100, 'test', true])
    })

    it('should fire widget-promoted event when widget is promoted', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input', type: 'number' }],
      })

      const eventCapture = createEventCapture(subgraph.events, [
        'widget-promoted',
        'widget-demoted',
      ])

      const { node } = createNodeWithWidget('Test Node')
      const subgraphNode = setupPromotedWidget(subgraph, node)

      // Check event was fired
      const promotedEvents = eventCapture.getEventsByType('widget-promoted')
      expect(promotedEvents).toHaveLength(1)
      expect(promotedEvents[0].detail.widget).toBeDefined()
      expect(promotedEvents[0].detail.subgraphNode).toBe(subgraphNode)

      eventCapture.cleanup()
    })

    it('should handle multiple widgets on same node', () => {
      const subgraph = createTestSubgraph({
        inputs: [
          { name: 'input1', type: 'number' },
          { name: 'input2', type: 'string' },
        ],
      })
      const slots = [...subgraph.inputNode.slots]

      // Create node with multiple widgets
      const multiWidgetNode = new LGraphNode('Multi Widget Node')
      const numInput = multiWidgetNode.addInput('num', 'number')
      const strInput = multiWidgetNode.addInput('str', 'string')

      const widget1 = new LegacyWidget({
        name: 'widget1',
        type: 'number',
        value: 10,
        y: 0,
        options: {},
        node: multiWidgetNode,
      })

      const widget2 = new LegacyWidget({
        name: 'widget2',
        type: 'string',
        value: 'hello',
        y: 40,
        options: {},
        node: multiWidgetNode,
      })

      multiWidgetNode.widgets = [widget1, widget2]
      numInput.widget = { name: widget1.name }
      strInput.widget = { name: widget2.name }
      subgraph.add(multiWidgetNode)

      // Connect both inputs
      slots[0].connect(multiWidgetNode.inputs[0], multiWidgetNode)
      slots[1].connect(multiWidgetNode.inputs[1], multiWidgetNode)

      // Create SubgraphNode
      const subgraphNode = createTestSubgraphNode(subgraph)

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(promotedWidgetStateByName(subgraphNode, 'input1').value).toBe(10)
      expect(promotedWidgetStateByName(subgraphNode, 'input2').value).toBe(
        'hello',
      )
    })

    it('should fire widget-demoted events when node is removed', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input', type: 'number' }],
      })

      const { node } = createNodeWithWidget('Test Node')
      const subgraphNode = setupPromotedWidget(subgraph, node)

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(promotedInputs(subgraphNode)).toHaveLength(1)

      const eventCapture = createEventCapture(subgraph.events, [
        'widget-demoted',
      ])

      // Remove the subgraph node
      subgraphNode.onRemoved()

      const demotedEvents = eventCapture.getEventsByType('widget-demoted')
      expect(demotedEvents).toHaveLength(0)
      expect(promotedInputs(subgraphNode)).toHaveLength(1)

      eventCapture.cleanup()
    })

    it('should not promote widget if input is not connected', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input', type: 'number' }],
      })

      const { node } = createNodeWithWidget('Test Node')
      subgraph.add(node)

      // Don't connect - just create SubgraphNode
      const subgraphNode = createTestSubgraphNode(subgraph)

      // No widgets should be promoted
      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
    })

    it('should handle disconnection of promoted widget', async () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input', type: 'number' }],
      })

      const { node } = createNodeWithWidget('Test Node')
      const subgraphNode = setupPromotedWidget(subgraph, node)
      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(promotedInputs(subgraphNode)).toHaveLength(1)

      subgraph.inputNode.slots[0].disconnect()

      // Demotion is deferred by a microtask so a same-tick reconnect (a
      // rewire) can cancel it instead of dropping the widget for one tick;
      // a genuine disconnect like this one still fully demotes once that
      // microtask runs.
      await Promise.resolve()

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(promotedInputs(subgraphNode)).toHaveLength(0)
      expect(
        useWidgetValueStore().getNodeWidgetIds(
          subgraphNode.rootGraph.id,
          subgraphNode.id,
        ),
      ).toEqual([])
    })

    it('drops the promoted widget from the host widget order when its subgraph input is removed', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'input', type: 'number' }],
      })
      const { node } = createNodeWithWidget('Test Node')
      const subgraphNode = setupPromotedWidget(subgraph, node)
      const store = useWidgetValueStore()
      const graphId = subgraphNode.rootGraph.id
      expect(store.getNodeWidgetIds(graphId, subgraphNode.id)).toHaveLength(1)

      subgraph.removeInput(subgraph.inputs[0])

      expect(store.getNodeWidgetIds(graphId, subgraphNode.id)).toEqual([])
    })

    it('keeps the host value and adopts the new target constraints when a disconnected input is reconnected', async () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'number', type: 'INT' }],
      })
      const host = createTestSubgraphNode(subgraph)
      subgraph.rootGraph.add(host)
      const a = createNodeWithWidget('A', 'number', 17, 'INT')
      const b = createNodeWithWidget('B', 'number', 29, 'INT')
      b.widget.options.max = 500
      subgraph.add(a.node)
      subgraph.add(b.node)
      const slot = subgraph.inputs[0]
      slot.connect(a.input, a.node)
      const widget = () => host.widgets.find((entry) => entry.name === 'number')
      const initial = widget()
      assert.exists(initial)
      initial.value = 77

      slot.disconnect()
      await Promise.resolve()

      expect(widget()).toBeUndefined()
      slot.connect(b.input, b.node)
      expect(widget()).toMatchObject({ value: 77, options: { max: 500 } })
      expect(
        useWidgetValueStore().getNodeWidgetIds(host.rootGraph.id, host.id),
      ).toEqual([widgetId(host.rootGraph.id, host.id, 'number')])
    })

    it('keeps the host value when the same source is reconnected after a disconnect', async () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })
      const { node: interior } = createNodeWithWidget('InteriorNode')
      const hostNode = setupPromotedWidget(subgraph, interior)
      writePromotedWidgetValue(hostNode, 0, 99)

      interior.disconnectInput(0, true)
      await Promise.resolve()

      expect(hostNode.widgets).toHaveLength(0)
      subgraph.inputNode.slots[0].connect(interior.inputs[0], interior)

      expect(promotedWidgetStateByName(hostNode, 'value').value).toBe(99)
    })

    it('keeps the host widget promoted while another interior widget is still connected', async () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })

      const { node: first } = createNodeWithWidget('First', 'number', 13)
      const { node: second, widget: secondWidget } = createNodeWithWidget(
        'Second',
        'number',
        27,
      )
      subgraph.add(first)
      subgraph.add(second)
      subgraph.inputNode.slots[0].connect(first.inputs[0], first)
      subgraph.inputNode.slots[0].connect(second.inputs[0], second)

      const subgraphNode = createTestSubgraphNode(subgraph)
      expect(promotedInputs(subgraphNode)).toHaveLength(1)
      expect(subgraph.inputNode.slots[0].linkIds).toHaveLength(2)
      // linkIds resolve in connection order, so `first` seeds the store.
      expect(promotedWidgetStateByName(subgraphNode, 'value').value).toBe(13)

      const repromotions: IBaseWidget[] = []
      subgraph.events.addEventListener('widget-promoted', (e) => {
        repromotions.push(e.detail.widget)
      })

      // Disconnect the interior widget that currently backs the promotion.
      // The input must re-resolve to the remaining interior widget — observable
      // as a repromotion event carrying that widget — not merely survive as a
      // stale binding to the removed source.
      first.disconnectInput(0, true)

      expect(subgraph.inputNode.slots[0].linkIds).toHaveLength(1)
      expect(promotedInputs(subgraphNode)).toHaveLength(1)
      expect(subgraphNode.widgets).toHaveLength(1)
      expect(repromotions).toStrictEqual([secondWidget])
      // Re-resolution deliberately keeps the store-backed value (see
      // widgetValueStore.registerWidget): rebinding must not clobber the
      // promoted value the user may have edited.
      expect(promotedWidgetStateByName(subgraphNode, 'value').value).toBe(13)

      second.disconnectInput(0, true)

      // Demotion is deferred by a microtask (see the rewire-desync
      // describe block below); this is a genuine disconnect with nothing
      // left to re-resolve to, so it still fully demotes once that
      // microtask runs.
      await Promise.resolve()

      expect(promotedInputs(subgraphNode)).toHaveLength(0)
      expect(subgraphNode.widgets).toHaveLength(0)
    })

    it('writes canvas edits back to the host widget store', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })

      const { node } = createNodeWithWidget('Test Node')
      const subgraphNode = setupPromotedWidget(subgraph, node)

      // Canvas interaction wraps the projected widget in a transient concrete
      // widget (toConcreteWidget), so the edit only reaches the store through
      // the widget callback, not the projected widget's value setter.
      const hostWidget = subgraphNode.widgets[0]
      const concrete = new NumberWidget(fromAny(hostWidget), subgraphNode)
      const canvas = fromAny<LGraphCanvas, unknown>({ graph_mouse: [0, 0] })
      concrete.setValue(99, { e: fromAny({}), node: subgraphNode, canvas })

      expect(promotedWidgetStateByName(subgraphNode, 'value').value).toBe(99)
    })

    it('keeps sibling hosts of one definition isolated across a rebind', async () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'STRING' }],
      })
      const {
        node: interiorNode,
        widget: interiorWidget,
        input: interiorInput,
      } = createNodeWithWidget('Interior', 'text', 'seeded', 'STRING')
      subgraph.add(interiorNode)
      subgraph.inputNode.slots[0].connect(interiorNode.inputs[0], interiorNode)

      const hostA = createTestSubgraphNode(subgraph, { id: 101 })
      const hostB = createTestSubgraphNode(subgraph, { id: 102 })

      hostA.widgets[0].value = 'a-edit'
      hostB.widgets[0].value = 'b-edit'
      expect(promotedWidgetStateByName(hostA, 'value').value).toBe('a-edit')
      expect(promotedWidgetStateByName(hostB, 'value').value).toBe('b-edit')
      expect(interiorWidget.value).toBe('seeded')

      interiorNode.disconnectInput(0)
      await Promise.resolve()
      subgraph.inputNode.slots[0].connect(interiorInput, interiorNode)

      expect(promotedWidgetStateByName(hostA, 'value').value).not.toBe('b-edit')
      expect(promotedWidgetStateByName(hostB, 'value').value).not.toBe('a-edit')
    })
  })

  describe('Nested Subgraph Widget Promotion', () => {
    it('should hydrate legacy -1 proxyWidgets to a concrete promoted widget with preserved options', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'batch_size', type: 'INT' }],
      })

      const interiorNode = new LGraphNode('EmptyLatentImage')
      const interiorInput = interiorNode.addInput('batch_size', 'INT')
      interiorNode.addOutput('LATENT', 'LATENT')
      interiorNode.addWidget('number', 'batch_size', 1, () => {}, {
        step: 10,
        min: 1,
      })
      interiorInput.widget = { name: 'batch_size' }
      subgraph.add(interiorNode)
      subgraph.inputNode.slots[0].connect(interiorNode.inputs[0], interiorNode)

      const hostNode = createTestSubgraphNode(subgraph)
      const serializedHostNode = hostNode.serialize()
      serializedHostNode.properties = {
        ...serializedHostNode.properties,
        proxyWidgets: [['-1', 'batch_size']],
      }

      hostNode.configure(serializedHostNode)

      expect(hostNode.widgets).toHaveLength(promotedInputs(hostNode).length)
      expect(promotedWidgetStateByName(hostNode, 'batch_size')).toMatchObject({
        name: 'batch_size',
        value: 1,
        options: expect.objectContaining({ step: 10 }),
      })
    })

    it('should prune proxyWidgets referencing nodes not in subgraph on configure', () => {
      const subgraph = createTestSubgraph({
        inputs: [
          { name: 'clip', type: 'CLIP' },
          { name: 'model', type: 'MODEL' },
          { name: 'vae', type: 'VAE' },
        ],
      })

      const { node: samplerNode } = createNodeWithWidget(
        'Sampler',
        'number',
        42,
        'number',
      )
      subgraph.add(samplerNode)
      subgraph.inputNode.slots[1].connect(samplerNode.inputs[0], samplerNode)

      // Add nodes without widget-connected inputs for the other slots
      const modelNode = new LGraphNode('ModelNode')
      modelNode.addInput('model', 'MODEL')
      subgraph.add(modelNode)

      const vaeNode = new LGraphNode('VAENode')
      vaeNode.addInput('vae', 'VAE')
      subgraph.add(vaeNode)

      const outerNode = createTestSubgraphNode(subgraph)
      const keptSamplerNodeId = String(samplerNode.id)

      outerNode.properties.proxyWidgets = [
        ['999', 'text'],
        ['998', 'text'],
        [keptSamplerNodeId, 'widget'],
      ]

      outerNode.configure(outerNode.serialize())

      expect(outerNode.widgets).toHaveLength(promotedInputs(outerNode).length)
      expect(promotedWidgetStateByName(outerNode, 'model').value).toBe(42)
      expect(outerNode.properties.proxyWidgets).toEqual([
        ['999', 'text'],
        ['998', 'text'],
        [keptSamplerNodeId, 'widget'],
      ])
      expect(keptSamplerNodeId).toBe(String(samplerNode.id))
    })

    it('resolves legacy prefixed proxyWidgets via the immediate child promoted-widget identity', () => {
      const rootGraph = createTestRootGraph()

      const innerSubgraph = createTestSubgraph({
        rootGraph,
        inputs: [{ name: 'seed', type: 'number' }],
      })

      const samplerNode = new LGraphNode('Sampler')
      const samplerInput = samplerNode.addInput('seed', 'number')
      samplerNode.addWidget('number', 'noise_seed', 123, () => {})
      samplerInput.widget = { name: 'noise_seed' }
      innerSubgraph.add(samplerNode)
      innerSubgraph.inputNode.slots[0].connect(
        samplerNode.inputs[0],
        samplerNode,
      )

      const outerSubgraph = createTestSubgraph({ rootGraph })
      const nestedNode = createTestSubgraphNode(innerSubgraph, {
        parentGraph: outerSubgraph,
      })
      outerSubgraph.add(nestedNode)

      const hostNode = createTestSubgraphNode(outerSubgraph, {
        parentGraph: rootGraph,
      })

      const serializedHostNode = hostNode.serialize()
      serializedHostNode.properties = {
        ...serializedHostNode.properties,
        proxyWidgets: [
          [
            String(nestedNode.id),
            `${nestedNode.id}: ${samplerNode.id}: noise_seed`,
          ],
        ],
      }

      hostNode.configure(serializedHostNode)
      flushProxyWidgetMigration({ hostNode })

      expect(hostNode.widgets).toHaveLength(promotedInputs(hostNode).length)
      expect(hostNode.properties.proxyWidgets).toBeUndefined()
      expect(hostNode.properties.proxyWidgetErrorQuarantine).toBeUndefined()
    })

    it('should preserve promoted widget entries after cloning', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'text', type: 'STRING' }],
      })

      const interiorNode = new LGraphNode('CLIPTextEncode')
      const interiorInput = interiorNode.addInput('text', 'STRING')
      interiorNode.addOutput('CONDITIONING', 'CONDITIONING')
      interiorNode.addWidget('text', 'text', '', () => {})
      interiorInput.widget = { name: 'text' }
      subgraph.add(interiorNode)
      subgraph.inputNode.slots[0].connect(interiorNode.inputs[0], interiorNode)

      const hostNode = createTestSubgraphNode(subgraph)
      const serialized = hostNode.serialize()

      const cloneNode = createTestSubgraphNode(subgraph)
      cloneNode.configure(serialized)

      expect(cloneNode.widgets).toHaveLength(promotedInputs(cloneNode).length)
      expect(promotedWidgetStateByName(cloneNode, 'text').value).toBe('')
    })
  })

  describe('Tooltip Promotion', () => {
    it('should preserve widget tooltip when promoting', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })

      const originalTooltip = 'This is a test tooltip'
      const eventCapture = createEventCapture(subgraph.events, [
        'widget-promoted',
      ])
      const { node } = createNodeWithWidget(
        'Test Node',
        'number',
        42,
        'number',
        originalTooltip,
      )
      const subgraphNode = setupPromotedWidget(subgraph, node)

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(
        eventCapture.getEventsByType('widget-promoted')[0].detail.widget
          .tooltip,
      ).toBe(originalTooltip)
      eventCapture.cleanup()
    })

    it('should handle widgets with no tooltip', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })

      const eventCapture = createEventCapture(subgraph.events, [
        'widget-promoted',
      ])
      const { node } = createNodeWithWidget('Test Node', 'number', 42, 'number')
      const subgraphNode = setupPromotedWidget(subgraph, node)

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(
        eventCapture.getEventsByType('widget-promoted')[0].detail.widget
          .tooltip,
      ).toBeUndefined()
      eventCapture.cleanup()
    })

    it('should preserve tooltips for multiple promoted widgets', () => {
      const subgraph = createTestSubgraph({
        inputs: [
          { name: 'input1', type: 'number' },
          { name: 'input2', type: 'string' },
        ],
      })
      const slots = [...subgraph.inputNode.slots]

      // Create node with multiple widgets with different tooltips
      const multiWidgetNode = new LGraphNode('Multi Widget Node')
      const numInput = multiWidgetNode.addInput('num', 'number')
      const strInput = multiWidgetNode.addInput('str', 'string')

      const widget1 = new LegacyWidget({
        name: 'widget1',
        type: 'number',
        value: 10,
        y: 0,
        options: {},
        node: multiWidgetNode,
        tooltip: 'Number widget tooltip',
      })

      const widget2 = new LegacyWidget({
        name: 'widget2',
        type: 'string',
        value: 'hello',
        y: 40,
        options: {},
        node: multiWidgetNode,
        tooltip: 'String widget tooltip',
      })

      multiWidgetNode.widgets = [widget1, widget2]
      numInput.widget = { name: widget1.name }
      strInput.widget = { name: widget2.name }
      subgraph.add(multiWidgetNode)

      // Connect both inputs
      slots[0].connect(multiWidgetNode.inputs[0], multiWidgetNode)
      slots[1].connect(multiWidgetNode.inputs[1], multiWidgetNode)

      const eventCapture = createEventCapture(subgraph.events, [
        'widget-promoted',
      ])
      const subgraphNode = createTestSubgraphNode(subgraph)

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(
        eventCapture
          .getEventsByType('widget-promoted')
          .map((event) => event.detail.widget.tooltip),
      ).toEqual(['Number widget tooltip', 'String widget tooltip'])
      eventCapture.cleanup()
    })

    it('should preserve original tooltip after promotion', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })

      const originalTooltip = 'Original tooltip'
      const eventCapture = createEventCapture(subgraph.events, [
        'widget-promoted',
      ])
      const { node } = createNodeWithWidget(
        'Test Node',
        'number',
        42,
        'number',
        originalTooltip,
      )
      const subgraphNode = setupPromotedWidget(subgraph, node)
      const state = promotedWidgetStateByName(subgraphNode, 'value')

      expect(subgraphNode.widgets).toHaveLength(
        promotedInputs(subgraphNode).length,
      )
      expect(
        eventCapture.getEventsByType('widget-promoted')[0].detail.widget
          .tooltip,
      ).toBe(originalTooltip)
      expect(state).toMatchObject({ name: 'value', type: 'number', value: 42 })
      eventCapture.cleanup()
    })
  })

  describe('SubgraphNode.serialize', () => {
    it('does not mutate interior widget values when serializing the host', () => {
      const subgraph = createTestSubgraph({
        inputs: [{ name: 'value', type: 'number' }],
      })
      const { node: interiorNode, widget: interiorWidget } =
        createNodeWithWidget('Interior')
      subgraph.add(interiorNode)
      subgraph.inputNode.slots[0].connect(interiorNode.inputs[0], interiorNode)

      const hostNode = createTestSubgraphNode(subgraph)
      writePromotedWidgetValue(hostNode, 0, 99)
      hostNode.serialize()

      expect(interiorWidget.value).toBe(42)
    })

    describe('host widget values', () => {
      type SourceSpec = {
        inputName: string
        title: string
        widgetType: TWidgetType
        slotType: ISlotType
        initialValue: WidgetValue
        withComfyClass?: boolean
        hugeMaxSeed?: boolean
      }
      type EditValue = string | number | boolean
      type EditSpec = {
        via: 'viewKey' | 'vue'
        index: number
        value: EditValue
      }
      type ReorderSpec = { kind: 'none' } | { kind: 'byName'; order: string[] }

      const text = (inputName: string, title: string): SourceSpec => ({
        inputName,
        title,
        widgetType: 'text',
        slotType: 'STRING',
        initialValue: '',
        withComfyClass: true,
      })
      const num = (
        inputName: string,
        title: string,
        initialValue = 0,
      ): SourceSpec => ({
        inputName,
        title,
        widgetType: 'number',
        slotType: 'number',
        initialValue,
      })
      const seed = (): SourceSpec => ({
        inputName: 'seed',
        title: 'Sampler',
        widgetType: 'number',
        slotType: 'INT',
        initialValue: 0,
        withComfyClass: true,
      })

      const TEXT_PAIR: SourceSpec[] = [
        text('first', 'First'),
        text('second', 'Second'),
      ]
      const NUMBER_PAIR: SourceSpec[] = [
        num('first', 'First', 1),
        num('second', 'Second', 2),
      ]
      const TEXT_TEXT_SEED: SourceSpec[] = [
        text('text_1', 'Positive'),
        text('text', 'Negative'),
        seed(),
      ]

      function buildSources(
        subgraph: ReturnType<typeof createTestSubgraph>,
        specs: SourceSpec[],
      ) {
        const built = specs.map((s) => {
          const created = createNodeWithWidget(
            s.title,
            s.widgetType,
            s.initialValue,
            s.slotType,
          )
          if (s.withComfyClass) created.node.comfyClass = s.title
          if (s.hugeMaxSeed) created.widget.options.max = 1125899906842624
          subgraph.add(created.node)
          return created
        })
        for (const [i, s] of specs.entries()) {
          subgraph
            .addInput(s.inputName, String(s.slotType))
            .connect(built[i].input, built[i].node)
        }
        return built
      }

      function applyEdit(
        host: ReturnType<typeof createTestSubgraphNode>,
        edit: EditSpec,
      ) {
        writePromotedWidgetValue(host, edit.index, edit.value)
      }

      function applyReorder(
        host: ReturnType<typeof createTestSubgraphNode>,
        r: ReorderSpec,
      ) {
        if (r.kind === 'byName') reorderSubgraphInputsByName(host, r.order)
      }

      function makeControlWidget(
        value: 'increment' | 'fixed',
        marker: boolean,
      ) {
        const base = {
          name: 'control_after_generate',
          value,
          serialize: false,
          beforeQueued: () => {},
          afterQueued: () => {},
        }
        return marker ? { ...base, [IS_CONTROL_WIDGET]: true } : base
      }

      type ReorderCase = {
        name: string
        sources: SourceSpec[]
        edits: EditSpec[]
        reorder: ReorderSpec
        expectedNames?: string[]
        expectedWidgetsValues?: unknown[]
        promptByIndex?: Record<number, unknown>
      }

      const reorderCases: ReorderCase[] = [
        {
          name: 'plain numbers via ViewKey, swap by name',
          sources: NUMBER_PAIR,
          edits: [
            { via: 'viewKey', index: 0, value: 111 },
            { via: 'viewKey', index: 1, value: 222 },
          ],
          reorder: { kind: 'byName', order: ['second', 'first'] },
          expectedNames: ['second', 'first'],
          expectedWidgetsValues: [222, 111],
        },
        {
          name: 'plain text via Vue, swap by name (widgets_values + prompt)',
          sources: TEXT_PAIR,
          edits: [
            { via: 'vue', index: 0, value: 'first value' },
            { via: 'vue', index: 1, value: 'second value' },
          ],
          reorder: { kind: 'byName', order: ['second', 'first'] },
          expectedWidgetsValues: ['second value', 'first value'],
          promptByIndex: { 0: 'first value', 1: 'second value' },
        },
        {
          name: 'mixed text/text/seed via ViewKey, swap seed up by name',
          sources: TEXT_TEXT_SEED,
          edits: [
            { via: 'viewKey', index: 0, value: 'positive prompt' },
            { via: 'viewKey', index: 1, value: 'negative prompt' },
            { via: 'viewKey', index: 2, value: 123456 },
          ],
          reorder: { kind: 'byName', order: ['text_1', 'seed', 'text'] },
          expectedWidgetsValues: ['positive prompt', 123456, 'negative prompt'],
          promptByIndex: {
            0: 'positive prompt',
            1: 'negative prompt',
            2: 123456,
          },
        },
        {
          name: 'mixed text/text/seed via Vue, swap seed up by name',
          sources: TEXT_TEXT_SEED,
          edits: [
            { via: 'vue', index: 0, value: 'positive prompt' },
            { via: 'vue', index: 1, value: 'negative prompt' },
            { via: 'vue', index: 2, value: 123456 },
          ],
          reorder: { kind: 'byName', order: ['text_1', 'seed', 'text'] },
          expectedWidgetsValues: ['positive prompt', 123456, 'negative prompt'],
          promptByIndex: {
            0: 'positive prompt',
            1: 'negative prompt',
            2: 123456,
          },
        },
      ]

      it.for(reorderCases)('$name', async (c) => {
        const subgraph = createTestSubgraph()
        const sources = buildSources(subgraph, c.sources)
        const host = createTestSubgraphNode(subgraph)
        if (c.promptByIndex) {
          host.comfyClass = 'Subgraph'
          host.graph?.add(host)
        }
        for (const edit of c.edits) applyEdit(host, edit)
        applyReorder(host, c.reorder)

        if (c.expectedNames) {
          expect(promotedInputs(host).map((input) => input.name)).toEqual(
            c.expectedNames,
          )
        }
        if (c.expectedWidgetsValues !== undefined) {
          expect(host.serialize().widgets_values).toEqual(
            c.expectedWidgetsValues,
          )
        }
        if (c.promptByIndex) {
          const { output } = await graphToPrompt(host.rootGraph)
          for (const [iStr, value] of Object.entries(c.promptByIndex)) {
            const i = Number(iStr)
            expect(
              output[`${host.id}:${sources[i].node.id}`].inputs.value,
            ).toBe(value)
          }
        }
      })

      type ControlCase = {
        name: string
        editVia: 'viewKey' | 'vue'
        controlMode: 'increment' | 'fixed'
        controlMarker: boolean
        seedHostValue: number
        mutateSourceSeedAfterReorder?: number
        expect: {
          promptSeed?: number
          sourceSeed?: number
        }
      }

      const controlCases: ControlCase[] = [
        {
          name: 'ViewKey + increment: source seed mutation after reorder is ignored in prompt',
          editVia: 'viewKey',
          controlMode: 'increment',
          controlMarker: false,
          seedHostValue: 123456,
          mutateSourceSeedAfterReorder: 789,
          expect: { promptSeed: 123456 },
        },
        {
          name: 'Vue + fixed: host-wins — does not push Vue value into source seed',
          editVia: 'vue',
          controlMode: 'fixed',
          controlMarker: false,
          seedHostValue: 123456,
          expect: { sourceSeed: 0 },
        },
      ]

      it.for(controlCases)('$name', async (c) => {
        const subgraph = createTestSubgraph()
        const sources = buildSources(
          subgraph,
          TEXT_TEXT_SEED.map((s) =>
            s.title === 'Sampler' ? { ...s, hugeMaxSeed: true } : s,
          ),
        )
        const seed = sources[2]
        const host = createTestSubgraphNode(subgraph)
        if (c.expect.promptSeed !== undefined) {
          host.comfyClass = 'Subgraph'
          host.graph?.add(host)
        }

        writePromotedWidgetValue(host, 0, 'positive prompt')
        writePromotedWidgetValue(host, 1, 'negative prompt')
        writePromotedWidgetValue(host, 2, c.seedHostValue)
        seed.widget.linkedWidgets = [
          makeControlWidget(c.controlMode, c.controlMarker) as never,
        ]

        reorderSubgraphInputsByName(host, ['text_1', 'seed', 'text'])

        if (c.mutateSourceSeedAfterReorder !== undefined) {
          seed.widget.value = c.mutateSourceSeedAfterReorder
        }

        if (c.expect.promptSeed !== undefined) {
          const { output } = await graphToPrompt(host.rootGraph)
          expect(output[`${host.id}:${seed.node.id}`].inputs.value).toBe(
            c.expect.promptSeed,
          )
        }
        if (c.expect.sourceSeed !== undefined) {
          expect(seed.widget.value).toBe(c.expect.sourceSeed)
        }
      })

      it('serializes promoted values from each host independently', () => {
        const subgraph = createTestSubgraph({
          inputs: [{ name: 'value', type: 'number' }],
        })

        const { node: interiorNode } = createNodeWithWidget('Interior')
        subgraph.add(interiorNode)
        subgraph.inputNode.slots[0].connect(
          interiorNode.inputs[0],
          interiorNode,
        )

        const firstHost = createTestSubgraphNode(subgraph, { id: 101 })
        const secondHost = createTestSubgraphNode(subgraph, { id: 102 })
        subgraph.rootGraph.add(firstHost)
        subgraph.rootGraph.add(secondHost)

        writePromotedWidgetValue(firstHost, 0, 111)
        writePromotedWidgetValue(secondHost, 0, 222)

        expect(firstHost.serialize().widgets_values).toEqual([111])
        expect(secondHost.serialize().widgets_values).toEqual([222])
      })

      it('does not persist source widget store fallback values after reordering', () => {
        const subgraph = createTestSubgraph()
        const sources = buildSources(subgraph, TEXT_PAIR)
        const host = createTestSubgraphNode(subgraph)
        const widgetStore = useWidgetValueStore()
        for (const { node, widget } of sources) {
          widgetStore.registerWidget(
            widgetId(host.rootGraph.id, node.id, widget.name),
            {
              type: widget.type,
              value: `${node.title} value`,
              options: {},
            },
          )
        }
        reorderSubgraphInputsByName(host, ['second', 'first'])
        expect(host.serialize().widgets_values).toEqual(['', ''])
      })

      it('does not acquire a host overlay when a source fallback is saved and reloaded', () => {
        const subgraph = createTestSubgraph({
          inputs: [{ name: 'value', type: 'STRING' }],
        })
        const { node: interiorNode, widget: interiorWidget } =
          createNodeWithWidget('Interior', 'text', '', 'STRING')
        subgraph.add(interiorNode)
        subgraph.inputNode.slots[0].connect(
          interiorNode.inputs[0],
          interiorNode,
        )

        const host = createTestSubgraphNode(subgraph, { id: 101 })
        const widgetStore = useWidgetValueStore()
        widgetStore.registerWidget(
          widgetId(host.rootGraph.id, interiorNode.id, interiorWidget.name),
          {
            type: interiorWidget.type,
            value: 'source fallback',
            options: {},
          },
        )
        const serialized = host.serialize()
        expect(serialized.widgets_values).toEqual([''])

        widgetStore.clearGraph(host.rootGraph.id)
        const reloaded = createTestSubgraphNode(subgraph, { id: 101 })
        reloaded.configure(serialized)

        expect(
          widgetStore.getNodeWidgets(reloaded.rootGraph.id, reloaded.id),
        ).toHaveLength(1)
        expect(reloaded.serialize().widgets_values).toEqual([''])
      })

      it('does not hydrate missing widgets_values entries as explicit host overlays', () => {
        const subgraph = createTestSubgraph()
        buildSources(subgraph, TEXT_PAIR)

        const host = createTestSubgraphNode(subgraph, { id: 101 })
        writePromotedWidgetValue(host, 1, 'second host value')
        const serialized = host.serialize()
        expect(serialized.widgets_values).toEqual(['', 'second host value'])

        const widgetStore = useWidgetValueStore()
        widgetStore.clearGraph(host.rootGraph.id)
        const reloaded = createTestSubgraphNode(subgraph, { id: 101 })
        reloaded.configure(serialized)

        expect(reloaded.widgets).toHaveLength(promotedInputs(reloaded).length)
        expect(
          widgetStore.getWidget(
            widgetId(reloaded.rootGraph.id, reloaded.id, 'first'),
          )?.value,
        ).toBe('')
        expect(
          widgetStore.getWidget(
            widgetId(reloaded.rootGraph.id, reloaded.id, 'second'),
          )?.value,
        ).toBe('second host value')
        expect(
          widgetStore.getNodeWidgets(reloaded.rootGraph.id, reloaded.id),
        ).toHaveLength(2)
        expect(reloaded.serialize().widgets_values).toEqual([
          '',
          'second host value',
        ])
      })

      it('preserves null promoted values through serialize and reload', () => {
        const subgraph = createTestSubgraph()
        buildSources(subgraph, TEXT_PAIR)

        const host = createTestSubgraphNode(subgraph, { id: 101 })
        writePromotedWidgetValue(host, 0, null)
        writePromotedWidgetValue(host, 1, null)

        const serialized = host.serialize()
        expect(serialized.widgets_values).toEqual([null, null])

        const widgetStore = useWidgetValueStore()
        widgetStore.clearGraph(host.rootGraph.id)
        const reloaded = createTestSubgraphNode(subgraph, { id: 101 })
        reloaded.configure(serialized)

        expect(
          promotedWidgetStates(reloaded).map((state) => state.value),
        ).toEqual([null, null])
      })

      it('reads a null store value back through the projected widget', () => {
        const subgraph = createTestSubgraph()
        buildSources(subgraph, TEXT_PAIR)
        const host = createTestSubgraphNode(subgraph)

        writePromotedWidgetValue(host, 0, null)

        expect(host.widgets[0]?.value).toBeNull()
      })

      it('preserves a null promoted value across reorder', () => {
        const subgraph = createTestSubgraph()
        buildSources(subgraph, TEXT_PAIR)
        const host = createTestSubgraphNode(subgraph)
        writePromotedWidgetValue(host, 0, null)
        writePromotedWidgetValue(host, 1, 'second value')

        reorderSubgraphInputsByName(host, ['second', 'first'])

        expect(host.serialize().widgets_values).toEqual(['second value', null])
      })

      it('restores a numeric string saved for a promoted number widget as a number', () => {
        const subgraph = createTestSubgraph({
          inputs: [{ name: 'value', type: 'number' }],
        })
        const { node: interiorNode } = createNodeWithWidget(
          'Interior',
          'number',
          7,
        )
        const serialized = setupPromotedWidget(
          subgraph,
          interiorNode,
        ).serialize()
        serialized.widgets_values = ['42']

        const reloaded = createTestSubgraphNode(subgraph)
        reloaded.configure(serialized)

        expect(promotedWidgetStateByName(reloaded, 'value').value).toBe(42)
      })
    })

    describe('proxyWidgets is no longer re-emitted', () => {
      it('does not write properties.proxyWidgets after serialize', () => {
        const subgraph = createTestSubgraph({
          inputs: [{ name: 'value', type: 'number' }],
        })

        const { node: interiorNode } = createNodeWithWidget('Interior')
        subgraph.add(interiorNode)
        subgraph.inputNode.slots[0].connect(
          interiorNode.inputs[0],
          interiorNode,
        )

        const hostNode = createTestSubgraphNode(subgraph)
        delete hostNode.properties.proxyWidgets

        const serialized = hostNode.serialize()

        expect(serialized.properties?.proxyWidgets).toBeUndefined()
        expect(hostNode.properties.proxyWidgets).toBeUndefined()
      })

      it('preserves a pre-existing legacy proxyWidgets property without re-deriving it', () => {
        const subgraph = createTestSubgraph()
        const hostNode = createTestSubgraphNode(subgraph)

        const legacy: SerializedProxyWidgetTuple[] = [['7', 'seed']]
        hostNode.properties.proxyWidgets = legacy

        const serialized = hostNode.serialize()

        expect(serialized.properties?.proxyWidgets).toStrictEqual(legacy)
      })
    })

    describe('previewExposures round-trip', () => {
      const CANVAS = '$$canvas-image-preview'
      const exposure12 = {
        sourceNodeId: toNodeId('12'),
        sourcePreviewName: CANVAS,
      }
      const exposure14 = {
        sourceNodeId: toNodeId('14'),
        sourcePreviewName: 'videopreview',
      }
      const serializedExposure12 = {
        sourceNodeId: '12',
        sourcePreviewName: CANVAS,
      }
      const serializedExposure14 = {
        sourceNodeId: '14',
        sourcePreviewName: 'videopreview',
      }
      const named12 = { name: CANVAS, ...serializedExposure12 }
      const named14 = { name: 'videopreview', ...serializedExposure14 }

      it('hydrates previewExposures into the store during configure', () => {
        const hostNode = createTestSubgraphNode(createTestSubgraph())
        hostNode.properties.previewExposures = [
          { name: 'preview', ...exposure12 },
        ]
        hostNode._internalConfigureAfterSlots()

        expect(
          usePreviewExposureStore().getExposures(
            hostNode.rootGraph.id,
            String(hostNode.id),
          ),
        ).toEqual([{ name: 'preview', ...exposure12 }])
      })

      it('addresses legacy video and animation previews by the canvas preview name once per source, keeping nested host exposure names', () => {
        const subgraph = createTestSubgraph()
        const nestedHost = createTestSubgraphNode(createTestSubgraph(), {
          id: 13,
        })
        subgraph.add(nestedHost)
        const hostNode = createTestSubgraphNode(subgraph)
        hostNode.properties.previewExposures = [
          {
            name: 'video-preview',
            sourceNodeId: '12',
            sourcePreviewName: 'video-preview',
          },
          { name: CANVAS, sourceNodeId: '12', sourcePreviewName: CANVAS },
          {
            name: 'animation',
            sourceNodeId: '14',
            sourcePreviewName: '$$comfy_animation_preview',
          },
          {
            name: 'nested',
            sourceNodeId: '13',
            sourcePreviewName: 'video-preview',
          },
        ]
        hostNode._internalConfigureAfterSlots()

        expect(
          usePreviewExposureStore()
            .getExposures(hostNode.rootGraph.id, String(hostNode.id))
            .map(({ sourceNodeId, sourcePreviewName }) => [
              sourceNodeId,
              sourcePreviewName,
            ]),
        ).toEqual([
          ['12', CANVAS],
          ['14', CANVAS],
          ['13', 'video-preview'],
        ])
      })

      it('moves a nested host raw-ID entry to its owner-scoped locator', () => {
        const outer = createTestSubgraph()
        const hostNode = createTestSubgraphNode(createTestSubgraph(), {
          id: 21,
        })
        outer.add(hostNode)
        const rootGraphId = hostNode.rootGraph.id
        const rawLocator = createNodeLocatorId(null, hostNode.id)
        const scopedLocator = getPreviewExposureHostLocator(hostNode)
        expect(scopedLocator).not.toBeNull()
        if (!scopedLocator) return
        const store = usePreviewExposureStore()
        store.setExposures(rootGraphId, rawLocator, [
          { name: 'preview', ...exposure12 },
        ])

        hostNode._internalConfigureAfterSlots()

        expect(store.getExposures(rootGraphId, scopedLocator)).toEqual([
          { name: 'preview', ...exposure12 },
        ])
        expect(store.getExposures(rootGraphId, rawLocator)).toEqual([])
        expect(hostNode.serialize().properties?.previewExposures).toEqual([
          { name: 'preview', ...serializedExposure12 },
        ])
      })

      type SerializeCase = {
        name: string
        addExposures: (typeof exposure12)[]
        staleProperty?: {
          name: string
          sourceNodeId: string
          sourcePreviewName: string
        }[]
        expected: (typeof named12)[] | undefined
        expectLiveUnchanged?: boolean
      }

      const serializeCases: SerializeCase[] = [
        {
          name: 'writes previewExposures from the store on serialize',
          addExposures: [exposure12, exposure14],
          expected: [named12, named14],
        },
        {
          name: 'writes empty previewExposures when the store has no entries for the host',
          addExposures: [],
          staleProperty: [
            { name: 'stale', sourceNodeId: '0', sourcePreviewName: CANVAS },
          ],
          expected: [],
          expectLiveUnchanged: true,
        },
      ]

      it.for(serializeCases)('$name', (c) => {
        const hostNode = createTestSubgraphNode(createTestSubgraph())
        if (c.staleProperty)
          hostNode.properties.previewExposures = c.staleProperty
        const store = usePreviewExposureStore()
        for (const e of c.addExposures) {
          store.addExposure(hostNode.rootGraph.id, String(hostNode.id), e)
        }

        const serialized = hostNode.serialize()
        expect(serialized.properties?.previewExposures).toEqual(c.expected)
        if (c.expectLiveUnchanged) {
          expect(hostNode.properties.previewExposures).toEqual(c.staleProperty)
        }
      })

      it('preserves an explicit empty previewExposures across reload, ignoring legacy locator entries', () => {
        const hostNode = createTestSubgraphNode(createTestSubgraph())
        const rootGraphId = hostNode.rootGraph.id
        const hostLocator = String(hostNode.id)
        const store = usePreviewExposureStore()

        const serialized = hostNode.serialize()
        expect(serialized.properties?.previewExposures).toEqual([])

        const legacyKey = createNodeLocatorId(rootGraphId, hostNode.id)
        store.setExposures(rootGraphId, legacyKey, [
          { name: 'legacy', ...exposure12 },
        ])
        store.setExposures(rootGraphId, hostLocator, [])

        hostNode.properties.previewExposures =
          serialized.properties?.previewExposures
        hostNode._internalConfigureAfterSlots()

        expect(store.getExposures(rootGraphId, hostLocator)).toEqual([])
      })

      it('serializes preview exposures per host instance', () => {
        const subgraph = createTestSubgraph()
        const firstHost = createTestSubgraphNode(subgraph, { id: 101 })
        const secondHost = createTestSubgraphNode(subgraph, { id: 102 })
        subgraph.rootGraph.add(firstHost)
        subgraph.rootGraph.add(secondHost)

        const store = usePreviewExposureStore()
        store.addExposure(
          firstHost.rootGraph.id,
          String(firstHost.id),
          exposure12,
        )
        store.addExposure(
          firstHost.rootGraph.id,
          String(secondHost.id),
          exposure14,
        )

        const firstExposures =
          firstHost.serialize().properties?.previewExposures
        const secondExposures =
          secondHost.serialize().properties?.previewExposures
        assert(
          Array.isArray(firstExposures),
          'Expected serialized previewExposures arrays',
        )
        assert(
          Array.isArray(secondExposures),
          'Expected serialized previewExposures arrays',
        )

        expect(firstExposures).toEqual([named12])
        expect(secondExposures).toEqual([named14])
        for (const exposed of [firstExposures[0], secondExposures[0]]) {
          expect(exposed).not.toHaveProperty('hostInstanceId')
          expect(exposed).not.toHaveProperty('hostNodeLocator')
          expect(exposed).not.toHaveProperty('rootGraphId')
        }
      })
    })

    describe('proxyWidgetErrorQuarantine', () => {
      it('preserves quarantine entries through serialize and is inert at runtime', () => {
        const subgraph = createTestSubgraph()
        const hostNode = createTestSubgraphNode(subgraph)

        appendQuarantine(hostNode, [
          makeQuarantineEntry({
            originalEntry: ['7', 'seed'],
            reason: 'missingSourceNode',
            hostValue: 42,
          }),
        ])

        const serialized = hostNode.serialize()
        const quarantine = serialized.properties?.proxyWidgetErrorQuarantine
        expect(Array.isArray(quarantine)).toBe(true)
        expect(quarantine).toHaveLength(1)

        expect(
          hostNode.widgets.some(
            (w) => 'sourceNodeId' in w && w.sourceNodeId === '7',
          ),
        ).toBe(false)
      })

      it('removes the property entirely when quarantine is empty', () => {
        const subgraph = createTestSubgraph()
        const hostNode = createTestSubgraphNode(subgraph)
        hostNode.properties.proxyWidgetErrorQuarantine = []

        const serialized = hostNode.serialize()

        expect(
          serialized.properties?.proxyWidgetErrorQuarantine,
        ).toBeUndefined()
        expect(hostNode.properties.proxyWidgetErrorQuarantine).toEqual([])
      })

      it('restores host values by input name when widgets_values is out of order', () => {
        const subgraph = createTestSubgraph({
          inputs: [
            { name: 'unet_name', type: 'COMBO' },
            { name: 'clip_name', type: 'COMBO' },
            { name: 'steps', type: 'INT' },
          ],
        })
        const slots = [...subgraph.inputNode.slots]

        const unetNode = new LGraphNode('UNETLoader')
        const unetInput = unetNode.addInput('unet_name', 'COMBO')
        unetNode.addWidget(
          'combo',
          'unet_name',
          'z_image_turbo_bf16.safetensors',
          () => {},
          { values: ['z_image_turbo_bf16.safetensors'] },
        )
        unetInput.widget = { name: 'unet_name' }
        subgraph.add(unetNode)
        slots[0].connect(unetNode.inputs[0], unetNode)

        const clipNode = new LGraphNode('CLIPLoader')
        const clipInput = clipNode.addInput('clip_name', 'COMBO')
        clipNode.addWidget(
          'combo',
          'clip_name',
          'qwen_3_4b.safetensors',
          () => {},
          { values: ['qwen_3_4b.safetensors'] },
        )
        clipInput.widget = { name: 'clip_name' }
        subgraph.add(clipNode)
        slots[1].connect(clipNode.inputs[0], clipNode)

        const samplerNode = new LGraphNode('KSampler')
        const stepsInput = samplerNode.addInput('steps', 'INT')
        samplerNode.addWidget('number', 'steps', 8, () => {})
        stepsInput.widget = { name: 'steps' }
        subgraph.add(samplerNode)
        slots[2].connect(samplerNode.inputs[0], samplerNode)

        const hostNode = createTestSubgraphNode(subgraph)
        const serialized = hostNode.serialize()

        serialized.widgets_values = [
          8,
          'qwen_3_4b.safetensors',
          'z_image_turbo_bf16.safetensors',
        ]
        serialized.properties = {
          ...serialized.properties,
          proxyWidgetErrorQuarantine: [
            {
              originalEntry: ['-1', 'steps'] as SerializedProxyWidgetTuple,
              reason: 'missingSourceNode',
              hostValue: 8,
              attemptedAtVersion: 1,
            },
            {
              originalEntry: ['-1', 'clip_name'] as SerializedProxyWidgetTuple,
              reason: 'missingSourceNode',
              hostValue: 'qwen_3_4b.safetensors',
              attemptedAtVersion: 1,
            },
            {
              originalEntry: ['-1', 'unet_name'] as SerializedProxyWidgetTuple,
              reason: 'missingSourceNode',
              hostValue: 'z_image_turbo_bf16.safetensors',
              attemptedAtVersion: 1,
            },
          ],
        }

        const reloaded = createTestSubgraphNode(subgraph)
        reloaded.configure(serialized)

        const byName = new Map(
          reloaded.inputs.map((input) => [
            input.name,
            input.widgetId
              ? useWidgetValueStore().getWidget(input.widgetId)?.value
              : undefined,
          ]),
        )
        expect(byName.get('unet_name')).toBe('z_image_turbo_bf16.safetensors')
        expect(byName.get('clip_name')).toBe('qwen_3_4b.safetensors')
        expect(byName.get('steps')).toBe(8)
      })

      it.for([
        { mode: 'positional', fallbackNames: undefined },
        { mode: 'named via fallback names', fallbackNames: ['value'] },
      ])(
        'restores a null quarantined host value with $mode restoration',
        ({ fallbackNames }) => {
          const subgraph = createTestSubgraph({
            inputs: [{ name: 'value', type: 'STRING' }],
          })
          const { node: interiorNode } = createNodeWithWidget(
            'Interior',
            'text',
            'interior default',
            'STRING',
          )
          subgraph.add(interiorNode)
          subgraph.inputNode.slots[0].connect(
            interiorNode.inputs[0],
            interiorNode,
          )

          const hostNode = createTestSubgraphNode(subgraph)
          const serialized = hostNode.serialize()
          serialized.widgets_values = ['stale value']
          serialized.widgets_values_named = { value: 'named value' }
          serialized.properties = {
            ...serialized.properties,
            proxyWidgetErrorQuarantine: [
              {
                originalEntry: ['-1', 'value'] as SerializedProxyWidgetTuple,
                reason: 'missingSourceNode',
                hostValue: null,
                attemptedAtVersion: 1,
              },
            ],
          }

          class Host extends SubgraphNode {
            static override nodeData = {
              name: 'Host',
              fallbackWidgetsValuesNames: fallbackNames,
            }
          }
          const reloaded = new Host(subgraph.rootGraph, subgraph, serialized)
          reloaded.configure(serialized)

          expect(promotedWidgetStateByName(reloaded, 'value').value).toBeNull()

          reloaded.configure(
            {
              ...serialized,
              properties: {},
              widgets_values_named: { value: 'fresh value' },
            },
            { restoreNamed: true },
          )

          expect(promotedWidgetStateByName(reloaded, 'value').value).toBe(
            'fresh value',
          )
        },
      )

      it('keeps a saved prompt over a legacy migration value on ordinary named load', () => {
        const subgraph = createTestSubgraph({
          inputs: [{ name: 'prompt', type: 'STRING' }],
        })
        const { node: interiorNode } = createNodeWithWidget(
          'Interior',
          'text',
          'interior default',
          'STRING',
        )
        subgraph.add(interiorNode)
        subgraph.inputNode.slots[0].connect(
          interiorNode.inputs[0],
          interiorNode,
        )

        const original = LiteGraph.namedValuesRestore
        onTestFinished(() => {
          LiteGraph.namedValuesRestore = original
        })
        LiteGraph.namedValuesRestore = true

        const host = createTestSubgraphNode(subgraph)
        const saved = host.serialize()
        host.configure({
          ...saved,
          widgets_values: ['edited prompt'],
          widgets_values_named: { prompt: 'edited prompt' },
          properties: {
            ...saved.properties,
            proxyWidgetErrorQuarantine: [
              {
                originalEntry: [
                  '-1',
                  'prompt',
                ] satisfies SerializedProxyWidgetTuple,
                reason: 'missingSourceNode',
                hostValue: 'value at migration',
                attemptedAtVersion: 1,
              },
            ],
          },
        })

        expect(promotedWidgetStateByName(host, 'prompt').value).toBe(
          'edited prompt',
        )
      })

      it('keeps an edit made after migration when the workflow is saved and reopened', () => {
        const subgraph = createTestSubgraph({
          inputs: [{ name: 'prompt', type: 'STRING' }],
        })
        const { node: interiorNode } = createNodeWithWidget(
          'Interior',
          'text',
          'interior default',
          'STRING',
        )
        subgraph.add(interiorNode)
        subgraph.inputNode.slots[0].connect(
          interiorNode.inputs[0],
          interiorNode,
        )

        const hostNode = createTestSubgraphNode(subgraph)
        const migrated = hostNode.serialize()
        migrated.widgets_values = ['value at migration']
        migrated.properties = {
          ...migrated.properties,
          proxyWidgetErrorQuarantine: [
            {
              originalEntry: [
                '-1',
                'prompt',
              ] satisfies SerializedProxyWidgetTuple,
              reason: 'missingSourceNode',
              hostValue: 'value at migration',
              attemptedAtVersion: 1,
            },
          ],
        }

        const opened = createTestSubgraphNode(subgraph)
        opened.configure(migrated)
        writePromotedWidgetValue(opened, 0, 'edited prompt')
        const saved = opened.serialize()

        useWidgetValueStore().clearGraph(subgraph.rootGraph.id)
        const reopened = createTestSubgraphNode(subgraph)
        reopened.configure(saved)

        expect(promotedWidgetStateByName(reopened, 'prompt').value).toBe(
          'edited prompt',
        )
        expect(saved.properties?.proxyWidgetErrorQuarantine).toEqual([
          {
            originalEntry: ['-1', 'prompt'],
            reason: 'missingSourceNode',
            attemptedAtVersion: 1,
          },
        ])
      })
    })
  })
})

// PM-1328 / PM-1253 / PM-1254: wiring a new source into the interior link
// behind one promoted widget (e.g. "prompt") was dropping/visually duplicating
// the *other*, unrelated promoted widgets (e.g. width/height/seed) on the
// same host node. Confirmed mechanism: SubgraphInputNode's
// 'input-disconnected' handler (SubgraphNode.ts) used to demote the widget
// synchronously while deferring the matching `widgetValueStore` cleanup to a
// `queueMicrotask`, leaving `hostNode.widgets.length` and the store's tracked
// id count for that node disagreeing for one tick -- exactly the window the
// Vue widget grid (useProcessedWidgets) reads from two different sources to
// render. The fix defers the demotion itself by a microtask, canceled by a
// same-tick reconnect, so a rewire never drops the widget at all.
describe('Promoted widget rewire desync (PM-1328 / PM-1253 / PM-1254)', () => {
  function makeInteriorNode(title: string, value: WidgetValue = 1) {
    const node = new LGraphNode(title)
    const input = node.addInput('value', 'number')
    node.addOutput('out', 'number')
    const widget: LegacyWidget = new LegacyWidget({
      name: 'widget',
      type: 'number',
      value,
      y: 0,
      options: {},
      node,
    })
    node.widgets = [widget]
    input.widget = { name: widget.name }
    return node
  }

  it('keeps every promoted widget present while rewiring the interior link behind one of them', async () => {
    const subgraph = createTestSubgraph({
      inputs: [
        { name: 'text', type: 'number' },
        { name: 'seed', type: 'number' },
        { name: 'width', type: 'number' },
        { name: 'height', type: 'number' },
      ],
    })
    const slots = [...subgraph.inputNode.slots]

    const textNode = makeInteriorNode('TextNode')
    const seedNode = makeInteriorNode('SeedNode')
    const widthNode = makeInteriorNode('WidthNode')
    const heightNode = makeInteriorNode('HeightNode')
    const replacementTextNode = makeInteriorNode('ReplacementTextNode', 2)
    subgraph.add(textNode)
    subgraph.add(seedNode)
    subgraph.add(widthNode)
    subgraph.add(heightNode)
    subgraph.add(replacementTextNode)

    slots[0].connect(textNode.inputs[0], textNode)
    slots[1].connect(seedNode.inputs[0], seedNode)
    slots[2].connect(widthNode.inputs[0], widthNode)
    slots[3].connect(heightNode.inputs[0], heightNode)

    const hostNode = createTestSubgraphNode(subgraph)
    expect(hostNode.widgets).toHaveLength(4)

    // Rewire the interior link feeding the 'text' promoted widget onto a new
    // source node, exactly as a user (or agent) dragging a new node onto
    // that widget's socket does: the old link is removed before the new one
    // lands.
    textNode.disconnectInput(0, true)

    // The other, unrelated promoted widgets (seed/width/height) -- and the
    // rewired one itself -- must never disappear mid-rewire.
    expect(hostNode.widgets).toHaveLength(4)

    slots[0].connect(replacementTextNode.inputs[0], replacementTextNode)
    await Promise.resolve()

    expect(hostNode.widgets).toHaveLength(4)
    expect(promotedInputs(hostNode)).toHaveLength(4)
  })
})

// Speculative lead for PM-1328's duplication (not the confirmed disappear
// mechanism above): a promoted textarea's host widget is a DOMWidgetImpl
// living in useDomWidgetStore, materialized by createPromotedHostWidget
// (see multilineTextarea.ts, wired up the same way the app's real
// SubgraphNode subclass does in litegraphService.ts). Every other promoted
// widget is a plain store projection. The theory: if anything ever resolves
// a store-projected row for an input that already has a DOM host attached,
// the widget grid would render two rows for one input. `_projectPromotedWidget`
// guards this with `if (input._widget) return input._widget`, so this test
// exercises the guard across the real rebuild/rewire/configure sequence
// rather than asserting the guard exists in isolation.
describe('Promoted textarea dual-registration (PM-1328 duplication lead)', () => {
  class DomHostSubgraphNode extends SubgraphNode {
    protected override createPromotedHostWidget(
      input: INodeInputSlot,
      id: WidgetId,
      sourceWidget: Readonly<IBaseWidget>,
    ): IBaseWidget | undefined {
      return createPromotedMultilineWidget({
        subgraphNode: this,
        input,
        widgetId: id,
        sourceWidget,
      })
    }
  }

  function createSettledDomHostSubgraphNode(
    subgraph: Subgraph,
    parentGraph: LGraph = subgraph.rootGraph,
  ): SubgraphNode {
    const instanceData: ExportedSubgraphInstance = {
      id: subgraph.rootGraph.state.lastNodeId + 1,
      type: subgraph.id,
      pos: [100, 100],
      size: [200, 100],
      inputs: [],
      outputs: [],
      properties: {},
      flags: {},
      mode: 0,
      order: 0,
    }
    const node = new DomHostSubgraphNode(parentGraph, subgraph, instanceData)
    parentGraph.add(node)
    return node
  }

  function makeTextareaInteriorNode(title: string, value = 'hello') {
    const node = new LGraphNode(title)
    const input = node.addInput('value', 'STRING')
    const widget = fromAny<IBaseWidget, unknown>({
      name: 'widget',
      type: 'customtext',
      value,
      options: {},
      element: document.createElement('textarea'),
    })
    node.widgets = [widget]
    input.widget = { name: widget.name }
    return node
  }

  function textRowCount(hostNode: SubgraphNode): number {
    return hostNode.widgets.filter((widget) => widget.name === 'text').length
  }

  function domStoreEntryCount(hostNode: SubgraphNode): number {
    return [...useDomWidgetStore().widgetStates.values()].filter(
      (state) => state.widget.node === hostNode,
    ).length
  }

  it('keeps exactly one widget row and one DOM registration per input across a rewire', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    const textNode = makeTextareaInteriorNode('TextNode')
    subgraph.add(textNode)

    // Settle the host node in its graph *before* the interior link resolves
    // the promoted widget, matching how the real app always adds a
    // SubgraphNode before its subgraph's own construction-time links fire.
    const hostNode = createSettledDomHostSubgraphNode(subgraph)
    subgraph.inputNode.slots[0].connect(textNode.inputs[0], textNode)

    expect(textRowCount(hostNode)).toBe(1)
    expect(domStoreEntryCount(hostNode)).toBe(1)

    textNode.disconnectInput(0, true)
    expect(textRowCount(hostNode)).toBeLessThanOrEqual(1)
    expect(domStoreEntryCount(hostNode)).toBeLessThanOrEqual(1)

    subgraph.inputNode.slots[0].connect(textNode.inputs[0], textNode)
    expect(textRowCount(hostNode)).toBe(1)
    expect(domStoreEntryCount(hostNode)).toBe(1)
  })

  function createLinkedDomHost() {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    const textNode = makeTextareaInteriorNode('TextNode')
    subgraph.add(textNode)
    const hostNode = createSettledDomHostSubgraphNode(subgraph)
    subgraph.inputNode.slots[0].connect(textNode.inputs[0], textNode)
    const domHost = hostNode.widgets.find((widget) => widget.name === 'text')
    const id = hostNode.inputs[0].widgetId
    assert.exists(domHost)
    assert.exists(id)
    expect(domHost.type).toBe('customtext')
    return { hostNode, domHost, id }
  }

  function expectSurfacesAgree(
    hostNode: SubgraphNode,
    domHost: IBaseWidget,
    id: WidgetId,
    visible: boolean,
  ) {
    const entry = useWidgetValueStore().getWidgetVisibility(id)
    assert.exists(entry)
    expect(isInputHidden(hostNode, 'text')).toBe(!visible)
    expect(hostNode.isWidgetVisible(domHost)).toBe(visible)
    expect(hostNode.isWidgetRowVisible(domHost)).toBe(visible)
    expect(
      isWidgetVisibleOnSurface(entry, 'vueNode', { showAdvanced: false }),
    ).toBe(visible)
  }

  it.for([
    {
      path: 'hideInput',
      hide: (hostNode: SubgraphNode) => hideInput(hostNode, 'text'),
    },
    {
      path: 'setProperty',
      hide: (hostNode: SubgraphNode) =>
        hostNode.setProperty('hiddenInputs', ['text']),
    },
    {
      path: 'hideInput then configure(serialize())',
      hide: (hostNode: SubgraphNode) => {
        hideInput(hostNode, 'text')
        hostNode.configure(hostNode.serialize())
      },
    },
  ])(
    'keeps canvas, Vue node and panel on one Hide for the multiline host ($path)',
    ({ hide }) => {
      const { hostNode, domHost, id } = createLinkedDomHost()
      expectSurfacesAgree(hostNode, domHost, id, true)

      hide(hostNode)
      const hiddenHost = hostNode.widgets.find(
        (widget) => widget.name === 'text',
      )
      assert.exists(hiddenHost)
      expectSurfacesAgree(hostNode, hiddenHost, id, false)

      showInput(hostNode, 'text')
      expectSurfacesAgree(hostNode, hiddenHost, id, true)
    },
  )

  it('writes an extension hide on the multiline host into its store entry', () => {
    const { domHost, id } = createLinkedDomHost()

    domHost.options.hidden = true

    expect(
      useWidgetValueStore().getWidgetVisibility(id)?.suppression.byExtension,
    ).toBe(true)
  })

  it('clears a Hide on the multiline host when its input gets a cable', () => {
    const { hostNode, domHost } = createLinkedDomHost()
    hideInput(hostNode, 'text')
    expect(hostNode.isWidgetRowVisible(domHost)).toBe(false)

    const upstream = new LGraphNode('Upstream')
    upstream.addOutput('text', 'STRING')
    hostNode.graph!.add(upstream)
    upstream.connect(0, hostNode, 0)
    hostNode.updateComputedDisabled()

    expect(isInputHidden(hostNode, 'text')).toBe(false)
    expect(hostNode.isWidgetRowVisible(domHost)).toBe(true)
  })

  it('keeps a cabled multiline host shown in the store and disabled on canvas', () => {
    const { hostNode, domHost, id } = createLinkedDomHost()

    const upstream = new LGraphNode('Upstream')
    upstream.addOutput('text', 'STRING')
    hostNode.graph!.add(upstream)
    upstream.connect(0, hostNode, 0)
    hostNode.updateComputedDisabled()

    expect(domHost.connectionSuppressed).toBe(true)
    expect(domHost.computedDisabled).toBe(true)
    expect(
      useWidgetValueStore().getWidgetVisibility(id)?.suppression.byConnection,
    ).toBe(false)
  })

  it('keeps exactly one widget row and one DOM registration per input across a reconfigure', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    const textNode = makeTextareaInteriorNode('TextNode')
    subgraph.add(textNode)

    const hostNode = createSettledDomHostSubgraphNode(subgraph)
    subgraph.inputNode.slots[0].connect(textNode.inputs[0], textNode)
    expect(textRowCount(hostNode)).toBe(1)

    hostNode.configure(hostNode.serialize())

    expect(textRowCount(hostNode)).toBe(1)
    expect(domStoreEntryCount(hostNode)).toBe(1)
  })

  it('keeps the promoted textarea after its graph is deactivated and garbage is collected', async () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    const textNode = makeTextareaInteriorNode('TextNode')
    subgraph.add(textNode)

    const hostNode = createSettledDomHostSubgraphNode(subgraph)
    subgraph.inputNode.slots[0].connect(textNode.inputs[0], textNode)
    expect(domStoreEntryCount(hostNode)).toBe(1)

    unregisterDomWidgets(hostNode.rootGraph)
    await collectGarbage()
    registerDomWidgets(hostNode.rootGraph)

    expect(textRowCount(hostNode)).toBe(1)
    expect(domStoreEntryCount(hostNode)).toBe(1)
    const widget = hostNode.inputs[0]._widget
    expect(widget && 'element' in widget && widget.element).toBeInstanceOf(
      HTMLTextAreaElement,
    )
  })

  it('promotes a nested textarea as a textarea after the inner host was deactivated and garbage is collected', async () => {
    const innerSubgraph = createTestSubgraph({
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    const rootGraph = innerSubgraph.rootGraph
    const textNode = makeTextareaInteriorNode('TextNode')
    innerSubgraph.add(textNode)
    const outerSubgraph = createTestSubgraph({
      rootGraph,
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    const innerHost = createSettledDomHostSubgraphNode(
      innerSubgraph,
      outerSubgraph,
    )
    const outerHost = createSettledDomHostSubgraphNode(outerSubgraph)
    innerSubgraph.inputNode.slots[0].connect(textNode.inputs[0], textNode)
    expect(domStoreEntryCount(innerHost)).toBe(1)

    unregisterDomWidgets(rootGraph)
    await collectGarbage()
    registerDomWidgets(rootGraph)

    const innerSlot = innerHost.inputs.find((input) => input.name === 'text')
    assert.exists(innerSlot)
    outerSubgraph.inputNode.slots[0].connect(innerSlot, innerHost)

    expect(textRowCount(outerHost)).toBe(1)
    expect(domStoreEntryCount(outerHost)).toBe(1)
    const widget = outerHost.inputs[0]._widget
    expect(widget && 'element' in widget && widget.element).toBeInstanceOf(
      HTMLTextAreaElement,
    )
  })

  it('releases a directly unbound promoted widget on the next widgets read', async () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    const textNode = makeTextareaInteriorNode('TextNode')
    subgraph.add(textNode)

    const hostNode = createSettledDomHostSubgraphNode(subgraph)
    subgraph.inputNode.slots[0].connect(textNode.inputs[0], textNode)
    const released = new WeakRef(hostNode.inputs[0]._widget!)

    unregisterDomWidgets(hostNode.rootGraph)
    hostNode.inputs[0].widgetId = undefined
    hostNode.inputs[0]._widget = undefined
    void hostNode.widgets
    await collectGarbage()

    expect(released.deref()).toBeUndefined()
  })
})
