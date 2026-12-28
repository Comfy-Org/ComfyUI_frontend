import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { useLinkPresentationStore } from '@comfyorg/graph-state/linkPresentationStore'
import { useNameFieldStore } from '@comfyorg/graph-state/nameFieldStore'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import {
  createMockCanvasPointerEvent,
  createMockCanvasRenderingContext2D,
} from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { createTestNode } from '@comfyorg/litegraph/__fixtures__/nodeHelpers'
import { layoutGraphLinkBadges } from '@comfyorg/litegraph/canvas/linkBadgeRenderer'
import { drawHiddenLinkBadges } from '@comfyorg/litegraph/canvas/linkBadges'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LinkConnector,
} from '@comfyorg/litegraph/litegraph'
import type { Positionable, Subgraph } from '@comfyorg/litegraph/litegraph'
import {
  connectWithHiddenLink,
  convertOutputsToNamedLinks,
  getOutputLabels,
  getterLabel,
  isUnboundGetter,
  makeSetter,
  removeOutputName,
  renameNamedLinks,
  setOutputName,
} from '@comfyorg/litegraph/namedOutputs/namedOutputs'
import {
  nameFieldValue,
  openOutputNameField,
  submitNameField,
} from '@comfyorg/litegraph/namedOutputs/nameField'
import { inputLink } from '@comfyorg/litegraph/node/slotLinks'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import {
  reorderSubgraphInputs,
  reorderSubgraphOutputs,
} from '@comfyorg/litegraph/subgraph/subgraphUtils'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { getSlotLinkOptions } from '@/composables/graph/slotLinkMenu'
import type { SubMenuOption } from '@/renderer/extensions/graphContextMenu/menuOption'

function createHost(events: string[] = []) {
  return {
    emitBeforeChange: vi.fn(() => events.push('before')),
    emitAfterChange: vi.fn(() => events.push('after')),
    setDirty: vi.fn(),
    deselectAll: vi.fn(),
  }
}

function labels(entries: SubMenuOption[] = []): unknown[] {
  return entries.map(({ label, detail, submenu }) => {
    const text = detail ? `${label} ${detail}` : label
    return submenu ? { [text]: labels(submenu) } : text
  })
}

function pickerLabels(
  graph: LGraph,
  node: LGraphNode,
  direction: 'input' | 'output',
): unknown[] {
  const options = getSlotLinkOptions(
    createHost(),
    graph,
    { node, slot: 0, direction },
    { goTo: vi.fn() },
  )
  const id = direction === 'input' ? 'connectNamedOutput' : 'connectToInput'
  return labels(options.find((option) => option.id === id)?.submenu)
}

function nameOf(graph: LGraph, node: LGraphNode, slot = 0) {
  return getOutputLabels(graph, { node, slot })[0]
}

function badgeTextCalls(graph: LGraph): unknown[] {
  const host = {}
  const ctx = createMockCanvasRenderingContext2D({
    measureText: vi
      .fn()
      .mockReturnValue({ width: 50, actualBoundingBoxAscent: 8 }),
  })
  layoutGraphLinkBadges(host, ctx, graph, {}, '#fff')
  drawHiddenLinkBadges(ctx, host, [-1e6, -1e6, 2e6, 2e6])
  return vi.mocked(ctx.fillText).mock.calls.map(([text]) => text)
}

function outlinedBadgeTexts(graph: LGraph): Set<unknown> {
  const host = {}
  const outlined = new Set<unknown>()
  const ctx = createMockCanvasRenderingContext2D({
    measureText: vi
      .fn()
      .mockReturnValue({ width: 50, actualBoundingBoxAscent: 8 }),
  })
  vi.mocked(ctx.fillText).mockImplementation((text) => {
    if (ctx.fillStyle === '#fff') outlined.add(text)
  })
  layoutGraphLinkBadges(host, ctx, graph, {}, '#fff')
  drawHiddenLinkBadges(ctx, host, [-1e6, -1e6, 2e6, 2e6])
  return outlined
}

function badgeTexts(graph: LGraph): Set<unknown> {
  return new Set(badgeTextCalls(graph))
}

describe('named outputs', () => {
  it('connects an input to a named output with one hidden link, in one undo step', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const target = createTestNode(graph, ['MODEL'], [], 'Sampler')
    const events: string[] = []
    setOutputName(createHost(), graph, { node: source, slot: 0 }, ' model ')

    connectWithHiddenLink(
      createHost(events),
      graph,
      { node: source, slot: 0 },
      { node: target, slot: 0 },
    )

    const link = inputLink(graph, target.id, 0)
    assert.exists(link)
    expect(link.origin_id).toBe(source.id)
    expect(link.type).toBe('MODEL')
    expect(
      useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id),
    ).toEqual({ hidden: true, label: 'model' })
    expect(nameOf(graph, source, 0)).toBe('model')
    expect(events).toEqual(['before', 'after'])
  })

  it('names an unnamed output after its slot when connecting from it', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const target = createTestNode(graph, ['MODEL'])

    connectWithHiddenLink(
      createHost(),
      graph,
      { node: source, slot: 0 },
      { node: target, slot: 0 },
    )

    expect(nameOf(graph, source, 0)).toBe(source.outputs[0].name)
  })

  it('leaves an output unnamed when its connection is refused', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const target = createTestNode(graph, ['CLIP'])

    connectWithHiddenLink(
      createHost(),
      graph,
      { node: source, slot: 0 },
      { node: target, slot: 0 },
      'model',
    )

    expect(inputLink(graph, target.id, 0)).toBeUndefined()
    expect(getOutputLabels(graph, { node: source, slot: 0 })).toEqual([])
  })

  it('adds and connects a node whose output has no name, leaving it unnamed', () => {
    const graph = new LGraph()
    const reroute = new LGraphNode('Reroute')
    reroute.addOutput('', '*')
    const target = createTestNode(graph, ['MODEL'])

    graph.add(reroute)
    connectWithHiddenLink(
      createHost(),
      graph,
      { node: reroute, slot: 0 },
      { node: target, slot: 0 },
    )

    expect(inputLink(graph, target.id, 0)?.origin_id).toBe(reroute.id)
    expect(nameOf(graph, reroute, 0)).toBeUndefined()
  })

  it('keeps names with their outputs when an earlier output is removed, dropping the names of the removed one', () => {
    const graph = new LGraph()
    const node = createTestNode(graph, [], ['IMAGE', 'IMAGE', 'IMAGE'])
    for (const output of node.outputs) output.name = 'IMAGE'
    const host = createHost()
    for (const [slot, label] of ['first', 'second', 'third'].entries())
      setOutputName(host, graph, { node, slot }, label)

    node.removeOutput(0)
    node.addOutput('IMAGE', 'IMAGE')

    expect([0, 1, 2].map((slot) => nameOf(graph, node, slot))).toEqual([
      'second',
      'third',
      undefined,
    ])
    expect(node.serialize().properties?.outputNames).toEqual({
      IMAGE: [{ name: 'second', label: 'second' }],
      'IMAGE#1': [{ name: 'third', label: 'third' }],
    })
  })

  it('keeps the names of unnamed outputs when an output of another type is inserted before them', () => {
    const graph = new LGraph()
    const node = createTestNode(graph, [], ['IMAGE', 'IMAGE'])
    for (const output of node.outputs) output.name = ''
    const host = createHost()
    setOutputName(host, graph, { node, slot: 0 }, 'first')
    setOutputName(host, graph, { node, slot: 1 }, 'second')

    node.addOutput('', 'MASK')
    node.outputs.unshift(node.outputs.pop()!)

    expect([0, 1, 2].map((slot) => nameOf(graph, node, slot))).toEqual([
      undefined,
      'first',
      'second',
    ])
    expect(node.serialize().properties?.outputNames).toEqual({
      '#IMAGE': [{ name: 'first', label: 'first' }],
      '#IMAGE#1': [{ name: 'second', label: 'second' }],
    })
  })

  it('keeps names and getters when Rename Slot changes the output label', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['CLIP'], 'Loader')
    const target = createTestNode(graph, ['CLIP'], [], 'Encode')
    const output = { node: source, slot: 0 }
    const host = createHost()
    setOutputName(host, graph, output, 'clip')
    connectWithHiddenLink(host, graph, output, { node: target, slot: 0 })

    source.outputs[0].label = 'text encoder'

    expect(nameOf(graph, source)).toBe('clip')
    expect(
      pickerLabels(graph, createTestNode(graph, ['CLIP']), 'input'),
    ).toEqual([`clip (Loader #${source.id})`])
  })

  it('keeps names with the subgraph node outputs when the subgraph reorders its outputs', () => {
    const subgraph = createTestSubgraph({
      outputs: [
        { name: 'image', type: 'IMAGE' },
        { name: 'mask', type: 'MASK' },
        { name: 'count', type: 'INT' },
      ],
    })
    const graph = subgraph.rootGraph
    const node = createTestSubgraphNode(subgraph)
    graph.add(node)
    const host = createHost()
    for (const [slot, label] of ['pic', 'cutout', 'total'].entries())
      setOutputName(host, graph, { node, slot }, label)

    reorderSubgraphOutputs(subgraph, [2, 0, 1])

    expect([0, 1, 2].map((slot) => nameOf(graph, node, slot))).toEqual([
      'total',
      'pic',
      'cutout',
    ])
  })

  it('renames an output name with all its getters, and adds a name when only some getters are relabelled', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const [a, b] = [1, 2].map(() => createTestNode(graph, ['MODEL']))
    const host = createHost()
    const output = { node: source, slot: 0 }
    setOutputName(host, graph, output, 'backbone')
    const [linkA, linkB] = [a, b].map((node) => {
      connectWithHiddenLink(host, graph, output, { node, slot: 0 })
      const link = inputLink(graph, node.id, 0)
      assert.exists(link)
      return link.id
    })

    renameNamedLinks(host, graph, [linkB], 'custom')
    const split = getOutputLabels(graph, output)
    renameNamedLinks(host, graph, [linkA], 'trunk')

    expect(split).toEqual(['backbone', 'custom'])
    expect(getOutputLabels(graph, output)).toEqual(['custom', 'trunk'])
    expect(badgeTexts(graph)).toEqual(new Set(['trunk', 'custom']))
  })

  it('renames a stack of getters to a name another output holds with one suffixed name', () => {
    const graph = new LGraph()
    const holder = createTestNode(graph, [], ['MODEL'])
    const source = createTestNode(graph, [], ['MODEL'])
    const [a, b] = [1, 2].map(() => createTestNode(graph, ['MODEL']))
    const host = createHost()
    const output = { node: source, slot: 0 }
    setOutputName(host, graph, { node: holder, slot: 0 }, 'trunk')
    setOutputName(host, graph, output, 'backbone')
    const links = [a, b].map((node) => {
      connectWithHiddenLink(host, graph, output, { node, slot: 0 })
      const link = inputLink(graph, node.id, 0)
      assert.exists(link)
      return link
    })

    renameNamedLinks(
      host,
      graph,
      links.map((link) => link.id),
      'trunk',
    )

    expect(getOutputLabels(graph, output)).toEqual(['trunk#1'])
    expect(links.map((link) => getterLabel(graph, link))).toEqual([
      'trunk#1',
      'trunk#1',
    ])
  })

  it('gives an output several names, each with its own getters, offering each to inputs and drawing a nametag for each without getters', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const [getter, picker] = [1, 2].map(() => createTestNode(graph, ['MODEL']))
    const host = createHost()
    const output = { node: source, slot: 0 }
    for (const name of ['alpha', 'beta'])
      setOutputName(host, graph, output, name)
    connectWithHiddenLink(
      host,
      graph,
      output,
      { node: getter, slot: 0 },
      'beta',
    )
    const offered = pickerLabels(graph, picker, 'input')
    const drawn = badgeTextCalls(graph)
    const events: string[] = []

    removeOutputName(createHost(events), graph, { ...output, label: 'alpha' })

    expect(offered).toEqual([
      `alpha (Loader #${source.id})`,
      `beta (Loader #${source.id})`,
    ])
    expect(new Set(drawn)).toEqual(new Set(['alpha', 'beta']))
    expect(getOutputLabels(graph, output)).toEqual(['beta'])
    expect(badgeTextCalls(graph)).toEqual(['beta', 'beta'])
    expect(events).toEqual(['before', 'after'])
  })

  it.for(['input', 'output'] as const)(
    'offers no slot link options when the selected %s slot is gone',
    (direction) => {
      const graph = new LGraph()
      const source = createTestNode(graph, [], ['MODEL'], 'Loader')
      const target = createTestNode(graph, ['MODEL'], ['MODEL'], 'Sampler')
      setOutputName(createHost(), graph, { node: source, slot: 0 }, 'model')

      const options = getSlotLinkOptions(
        createHost(),
        graph,
        { node: target, slot: 1, direction },
        { goTo: vi.fn() },
      )

      expect(options).toEqual([])
    },
  )

  it('offers Remove Name as a picker for several names and as a direct action for one', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const host = createHost()
    const output = { node: source, slot: 0 }
    const removeOption = () =>
      getSlotLinkOptions(
        host,
        graph,
        { ...output, direction: 'output' },
        { goTo: vi.fn() },
      ).find(({ id }) => id === 'removeOutputName')
    for (const name of ['alpha', 'beta'])
      setOutputName(host, graph, output, name)
    const several = labels(removeOption()?.submenu)
    removeOption()
      ?.submenu?.find(({ label }) => label === 'alpha')
      ?.action?.()

    const single = removeOption()
    single?.action?.()

    expect([several, single?.submenu]).toEqual([['alpha', 'beta'], undefined])
    expect(getOutputLabels(graph, output)).toEqual([])
  })

  it('suffixes a name another output holds, whatever its type, and offers only type-compatible outputs', () => {
    const graph = new LGraph()
    const first = createTestNode(graph, [], ['MODEL'], 'Loader A')
    const latent = createTestNode(graph, [], ['LATENT'], 'Latent')
    const any = createTestNode(graph, [], ['*'], 'Anything')
    const clip = createTestNode(graph, [], ['CLIP'], 'Clip')
    const target = createTestNode(graph, ['MODEL,LATENT'], [], 'Sampler')
    const host = createHost()
    for (const node of [first, latent])
      setOutputName(host, graph, { node: node, slot: 0 }, 'model')
    const second = first.clone()
    assert.exists(second)
    second.title = 'Loader B'
    graph.add(second)
    setOutputName(host, graph, { node: any, slot: 0 }, 'wild')
    setOutputName(host, graph, { node: clip, slot: 0 }, 'text')

    expect(pickerLabels(graph, target, 'input')).toEqual([
      `model (Loader A #${first.id})`,
      `model#1 (Latent #${latent.id})`,
      `model#2 (Loader B #${second.id})`,
      `wild (Anything #${any.id})`,
    ])
  })

  it('offers only unconnected, type-compatible inputs as targets of an output', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'], 'Loader')
    const target = createTestNode(graph, ['MODEL', 'CLIP', 'MODEL'], [], 'T')
    connectWithHiddenLink(
      createHost(),
      graph,
      { node: source, slot: 0 },
      { node: target, slot: 2 },
    )

    expect(pickerLabels(graph, source, 'output')).toEqual([
      { [`T #${target.id}`]: ['input_0'] },
    ])
  })

  it.for([0.4, 1])(
    'keeps an output name with no links through schema %s',
    (version) => {
      const graph = new LGraph()
      const source = createTestNode(graph, [], ['MODEL'])
      setOutputName(createHost(), graph, { node: source, slot: 0 }, 'backbone')

      const restored = new LGraph()
      restored.configure(
        structuredClone(
          version === 0.4 ? graph.serialize() : graph.asSerialisable(),
        ),
      )

      const node = restored.getNodeById(source.id)
      assert.exists(node)
      expect(nameOf(restored, node)).toBe('backbone')
    },
  )

  it('copies output names with their node, suffixing each copy apart from every name in the graph', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    setOutputName(createHost(), graph, { node: source, slot: 0 }, 'backbone')
    const copy = source.clone()
    assert.exists(copy)
    graph.add(copy)
    const copyOfCopy = copy.clone()
    assert.exists(copyOfCopy)

    graph.add(copyOfCopy)

    expect(
      [source, copy, copyOfCopy].map(
        (node) => node.serialize().properties?.outputNames,
      ),
    ).toEqual([
      { output_0: [{ name: 'backbone', label: 'backbone' }] },
      { output_0: [{ name: 'backbone#1', label: 'backbone#1' }] },
      { output_0: [{ name: 'backbone#2', label: 'backbone#2' }] },
    ])
  })

  it('renames a pasted output that collides with a name, relabelling its pasted getter and leaving the original and its getter alone', () => {
    const graph = createTestRootGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const target = createTestNode(graph, ['MODEL'])
    const output = { node: source, slot: 0 }
    setOutputName(createHost(), graph, output, 'model')
    connectWithHiddenLink(createHost(), graph, output, {
      node: target,
      slot: 0,
    })
    const element = document.createElement('canvas')
    element.getContext = vi
      .fn()
      .mockReturnValue(createMockCanvasRenderingContext2D())
    const canvas = new LGraphCanvas(element, graph, {
      skip_render: true,
      skip_events: true,
    })

    canvas._deserializeItems(canvas._serializeItems([source, target]), {})

    expect(
      graph.nodes
        .filter((node) => node.outputs.length)
        .map((node) => node.serialize().properties?.outputNames),
    ).toEqual([
      { output_0: [{ name: 'model', label: 'model' }] },
      { output_0: [{ name: 'model#1', label: 'model#1' }] },
    ])
    const [, pastedTarget] = graph.nodes.filter((node) => node.inputs.length)
    const originalLink = inputLink(graph, target.id, 0)
    const pastedLink = inputLink(graph, pastedTarget.id, 0)
    assert.exists(originalLink)
    assert.exists(pastedLink)
    expect(originalLink.origin_id).toBe(source.id)
    expect(
      [originalLink, pastedLink].map((link) => getterLabel(graph, link)),
    ).toEqual(['model', 'model#1'])
  })

  it('gives the subgraph node the name of a setter converted into it, so the getters outside stay bound', () => {
    const graph = createTestRootGraph()
    onTestFinished(enableSubgraphNodeCreation(graph))
    const source = createTestNode(graph, [], ['MODEL'])
    const target = createTestNode(graph, ['MODEL'])
    const output = { node: source, slot: 0 }
    setOutputName(createHost(), graph, output, 'model')
    connectWithHiddenLink(createHost(), graph, output, {
      node: target,
      slot: 0,
    })

    const { node } = graph.convertToSubgraph(new Set<Positionable>([source]))

    const link = inputLink(graph, target.id, 0)
    assert.exists(link)
    expect(getOutputLabels(graph, { node, slot: 0 })).toEqual(['model'])
    expect(
      isUnboundGetter(
        graph,
        link,
        useLinkPresentationStore().getPresentation(
          graphScopeOf(graph),
          link.id,
        ),
      ),
    ).toBe(false)
  })

  it('resolves names only within their own graph, so a subgraph neither sees nor collides with the names of its parent', () => {
    const subgraph = createTestSubgraph()
    const graph = subgraph.rootGraph
    const host = createHost()
    const outer = createTestNode(graph, [], ['CLIP'], 'Outer')
    const inner = createTestNode(subgraph, [], ['CLIP'], 'Inner')
    setOutputName(host, graph, { node: outer, slot: 0 }, 'clip')
    setOutputName(host, subgraph, { node: inner, slot: 0 }, 'clip')

    expect(
      pickerLabels(subgraph, createTestNode(subgraph, ['CLIP']), 'input'),
    ).toEqual([`clip (Inner #${inner.id})`])
    expect(
      pickerLabels(graph, createTestNode(graph, ['CLIP']), 'input'),
    ).toEqual([`clip (Outer #${outer.id})`])
    expect(inner.serialize().properties?.outputNames).toEqual({
      output_0: [{ name: 'clip', label: 'clip' }],
    })
  })

  it('offers the names a subgraph input holds to the inputs inside, and lets a same-type output take one over with its getters', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'clip', type: 'CLIP' }],
    })
    const host = createHost()
    const input = { node: subgraph.inputNode, slot: 0 }
    const inner = createTestNode(subgraph, [], ['CLIP'], 'Inner')
    const reader = createTestNode(subgraph, ['CLIP'], [], 'Reader')
    setOutputName(host, subgraph, input, 'clip')

    expect(pickerLabels(subgraph, reader, 'input')).toEqual([
      'clip (Subgraph inputs)',
    ])
    connectWithHiddenLink(host, subgraph, input, { node: reader, slot: 0 })
    setOutputName(host, subgraph, { node: inner, slot: 0 }, 'clip')

    expect([
      getOutputLabels(subgraph, input),
      nameOf(subgraph, inner),
      inputLink(subgraph, reader.id, 0)?.origin_id,
    ]).toEqual([[], 'clip', inner.id])
  })

  it('disconnects a getter that vetoes the output taking over a subgraph input name', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'clip', type: 'CLIP' }],
    })
    const host = createHost()
    const input = { node: subgraph.inputNode, slot: 0 }
    const inner = createTestNode(subgraph, [], ['CLIP'], 'Inner')
    const [vetoing, accepting] = ['Vetoing', 'Accepting'].map((title) =>
      createTestNode(subgraph, ['CLIP'], [], title),
    )
    setOutputName(host, subgraph, input, 'clip')
    for (const reader of [vetoing, accepting])
      connectWithHiddenLink(host, subgraph, input, { node: reader, slot: 0 })
    vetoing.onConnectInput = (...args) => args[3] === subgraph.inputNode

    const takeover = setOutputName(
      host,
      subgraph,
      { node: inner, slot: 0 },
      'clip',
    )

    expect(takeover).toEqual({ ok: true, disconnected: ['Vetoing'] })
    expect([
      getOutputLabels(subgraph, input),
      nameOf(subgraph, inner),
      inputLink(subgraph, vetoing.id, 0),
      inputLink(subgraph, accepting.id, 0)?.origin_id,
    ]).toEqual([[], 'clip', undefined, inner.id])
  })

  it('connects a getter to a subgraph output like a node input, and moves it with its name to the output that takes the name over', () => {
    const subgraph = createTestSubgraph({
      outputs: [{ name: 'out', type: 'CLIP' }],
    })
    const host = createHost()
    const first = createTestNode(subgraph, [], ['CLIP'], 'First')
    const second = createTestNode(subgraph, [], ['CLIP'], 'Second')
    setOutputName(host, subgraph, { node: first, slot: 0 }, 'clip')
    const output = { node: subgraph.outputNode, slot: 0 }

    expect(pickerLabels(subgraph, second, 'output')).toEqual([
      { 'Subgraph outputs': ['out'] },
    ])
    connectWithHiddenLink(host, subgraph, { node: first, slot: 0 }, output)
    setOutputName(host, subgraph, { node: second, slot: 0 }, 'clip')

    const link = subgraph.getLink(subgraph.outputs[0].linkIds[0])
    assert.exists(link)
    expect([
      link.origin_id,
      getterLabel(subgraph, link),
      nameOf(subgraph, first),
    ]).toEqual([second.id, 'clip', undefined])
  })

  it.for([
    { min: 0, owner: 'original', names: [[], ['value']] },
    { min: 1, owner: 'destination', names: [['value'], []] },
  ])(
    'preserves all getter bindings when widget min=$min takes a min=1 name',
    ({ min, owner, names }) => {
      const graph = createTestSubgraph({
        inputs: [
          { name: 'destination', type: 'INT' },
          { name: 'original', type: 'INT' },
        ],
      })
      const [destination, original] = graph.inputs
      const host = createHost()
      const local = createTestNode(graph, ['INT'])
      local.inputs[0].widget = {
        name: local.addWidget('number', 'local', 0, () => {}, { min }).name,
      }
      destination.connect(local.inputs[0], local)
      const plain = createTestNode(graph, ['INT'])
      const numeric = createTestNode(graph, ['INT'])
      numeric.inputs[0].widget = {
        name: numeric.addWidget('number', 'value', 1, () => {}, { min: 1 })
          .name,
      }
      connectWithHiddenLink(
        host,
        graph,
        { node: graph.inputNode, slot: graph.inputs.indexOf(original) },
        { node: plain, slot: 0 },
        'value',
      )
      connectWithHiddenLink(
        host,
        graph,
        { node: graph.inputNode, slot: graph.inputs.indexOf(original) },
        { node: numeric, slot: 0 },
        'value',
      )

      setOutputName(
        host,
        graph,
        { node: graph.inputNode, slot: graph.inputs.indexOf(destination) },
        'value',
      )

      expect(
        [plain, numeric].map((node) => {
          const link = inputLink(graph, node.id, 0)
          assert.exists(link)
          return [graph.inputs[link.origin_slot].name, getterLabel(graph, link)]
        }),
      ).toEqual([
        [owner, 'value'],
        [owner, 'value'],
      ])
      expect(
        [destination, original].map((input) =>
          getOutputLabels(graph, {
            node: graph.inputNode,
            slot: graph.inputs.indexOf(input),
          }),
        ),
      ).toEqual(names)
    },
  )

  it('moves the name with its getter when taking over a widget reorders both subgraph inputs', () => {
    const graph = createTestSubgraph({
      inputs: [
        { name: 'destination', type: 'INT' },
        { name: 'original', type: 'INT' },
      ],
    })
    const [destination, original] = graph.inputs
    const reader = createTestNode(graph, ['INT'])
    reader.inputs[0].widget = {
      name: reader.addWidget('number', 'value', 1, () => {}, { min: 1 }).name,
    }
    const host = createHost()
    connectWithHiddenLink(
      host,
      graph,
      { node: graph.inputNode, slot: 1 },
      { node: reader, slot: 0 },
      'value',
    )

    setOutputName(host, graph, { node: graph.inputNode, slot: 0 }, 'value')

    const link = inputLink(graph, reader.id, 0)
    assert.exists(link)
    expect(graph.inputs[link.origin_slot]).toBe(destination)
    expect(
      [destination, original].map((input) =>
        getOutputLabels(graph, {
          node: graph.inputNode,
          slot: graph.inputs.indexOf(input),
        }),
      ),
    ).toEqual([['value'], []])
    expect(
      isUnboundGetter(
        graph,
        link,
        useLinkPresentationStore().getPresentation(
          graphScopeOf(graph),
          link.id,
        ),
      ),
    ).toBe(false)
  })

  it('refuses a widgetless subgraph input takeover when the getters have incompatible widgets', () => {
    const graph = createTestSubgraph({
      inputs: [{ name: 'value', type: 'INT' }],
    })
    const original = createTestNode(graph, [], ['INT'])
    const host = createHost()
    const readers = [1, 2].map((min) => {
      const node = createTestNode(graph, ['INT'])
      node.inputs[0].widget = {
        name: node.addWidget('number', 'value', min, () => {}, { min }).name,
      }
      connectWithHiddenLink(
        host,
        graph,
        { node: original, slot: 0 },
        { node, slot: 0 },
        'value',
      )
      return node
    })

    openOutputNameField(host, graph, { node: graph.inputNode, slot: 0 })
    const target = useNameFieldStore().target
    assert.exists(target)

    expect(submitNameField(host, graph, target, 'value')).toEqual({
      ok: false,
    })

    expect(
      readers.map((node) => inputLink(graph, node.id, 0)?.origin_id),
    ).toEqual([original.id, original.id])
    expect(getOutputLabels(graph, { node: original, slot: 0 })).toEqual([
      'value',
    ])
    expect(getOutputLabels(graph, { node: graph.inputNode, slot: 0 })).toEqual(
      [],
    )
  })

  it('refuses the whole subgraph input takeover when a getter feeds a subgraph output', () => {
    const graph = createTestSubgraph({
      inputs: [{ name: 'clip', type: 'CLIP' }],
      outputs: [{ name: 'clip', type: 'CLIP' }],
    })
    const original = createTestNode(graph, [], ['CLIP'])
    const first = createTestNode(graph, ['CLIP'])
    const host = createHost()
    const source = { node: original, slot: 0 }
    for (const target of [
      { node: first, slot: 0 },
      { node: graph.outputNode, slot: 0 },
    ])
      connectWithHiddenLink(host, graph, source, target, 'clip')
    const before = graph.asSerialisable()

    const takeover = makeSetter(
      host,
      graph,
      { ...source, label: 'clip' },
      { node: graph.inputNode, slot: 0 },
    )

    expect(graph.asSerialisable()).toEqual(before)
    expect(takeover).toEqual({ ok: false })
  })

  it('takes over a subgraph input name, disconnecting and reporting a getter whose callback refuses the subgraph input', () => {
    const graph = createTestSubgraph({
      inputs: [{ name: 'clip', type: 'CLIP' }],
    })
    const original = createTestNode(graph, [], ['CLIP'])
    const [accepting, refusing] = ['Accepting', 'Refusing'].map((title) =>
      createTestNode(graph, ['CLIP'], [], title),
    )
    const host = createHost()
    const source = { node: original, slot: 0 }
    for (const node of [accepting, refusing])
      connectWithHiddenLink(host, graph, source, { node, slot: 0 }, 'clip')
    refusing.onConnectInput = (...args) => args[3] !== graph.inputNode

    const takeover = makeSetter(
      host,
      graph,
      { ...source, label: 'clip' },
      { node: graph.inputNode, slot: 0 },
    )

    expect(takeover).toEqual({ ok: true, disconnected: ['Refusing'] })
    expect(
      [accepting, refusing].map(
        (node) => inputLink(graph, node.id, 0)?.origin_id,
      ),
    ).toEqual([graph.inputNode.id, undefined])
    expect(getOutputLabels(graph, { node: graph.inputNode, slot: 0 })).toEqual([
      'clip',
    ])
  })

  it('runs a getter callback once, during the move, so a callback that clears its input before connecting keeps the getter', () => {
    const graph = createTestSubgraph({
      inputs: [{ name: 'clip', type: 'CLIP' }],
    })
    const original = createTestNode(graph, [], ['CLIP'])
    const getter = createTestNode(graph, ['CLIP'])
    const host = createHost()
    const source = { node: original, slot: 0 }
    connectWithHiddenLink(
      host,
      graph,
      source,
      { node: getter, slot: 0 },
      'clip',
    )
    const clearInputFirst = vi.fn((slot: number) => {
      getter.disconnectInput(slot)
      return true
    })
    getter.onConnectInput = clearInputFirst

    makeSetter(
      host,
      graph,
      { ...source, label: 'clip' },
      { node: graph.inputNode, slot: 0 },
    )

    expect(inputLink(graph, getter.id, 0)?.origin_id).toBe(graph.inputNode.id)
    expect(clearInputFirst).toHaveBeenCalledTimes(1)
  })

  it('refuses a subgraph input takeover before an accepting getter callback can disconnect its other inputs', () => {
    const graph = createTestSubgraph({
      inputs: [{ name: 'clip', type: 'CLIP' }],
      outputs: [{ name: 'clip', type: 'CLIP' }],
    })
    const original = createTestNode(graph, [], ['CLIP'])
    const first = createTestNode(graph, ['CLIP', 'CLIP'])
    const host = createHost()
    const source = { node: original, slot: 0 }
    original.connect(0, first, 1)
    for (const target of [
      { node: first, slot: 0 },
      { node: graph.outputNode, slot: 0 },
    ])
      connectWithHiddenLink(host, graph, source, target, 'clip')
    first.onConnectInput = () => {
      first.disconnectInput(1)
      return true
    }
    const before = graph.asSerialisable()

    const applied = makeSetter(
      host,
      graph,
      { ...source, label: 'clip' },
      { node: graph.inputNode, slot: 0 },
    )

    expect(graph.asSerialisable()).toEqual(before)
    expect(applied).toEqual({ ok: false })
  })

  it('keeps node and subgraph input names separate when their owner IDs match', () => {
    const graph = createTestSubgraph({
      inputs: [{ name: 'clip', type: 'CLIP' }],
    })
    const node = new LGraphNode('Unrelated node')
    node.id = toNodeId(graph.id)
    node.addOutput('clip', 'CLIP')
    graph.rootGraph.add(node)
    const host = createHost()
    setOutputName(host, graph.rootGraph, { node, slot: 0 }, 'outer')
    setOutputName(host, graph, { node: graph.inputNode, slot: 0 }, 'inner')

    graph.addInput('second', 'CLIP')

    expect(nameOf(graph.rootGraph, node)).toBe('outer')
    expect(getOutputLabels(graph, { node: graph.inputNode, slot: 0 })).toEqual([
      'inner',
    ])
    expect(node.serialize().properties?.outputNames).toEqual({
      clip: [{ name: 'outer', label: 'outer' }],
    })
    expect(graph.asSerialisable().extra.outputNames).toEqual({
      [graph.inputs[0].id]: [{ name: 'inner', label: 'inner' }],
    })

    graph.rootGraph.remove(node)

    expect(getOutputLabels(graph, { node: graph.inputNode, slot: 0 })).toEqual([
      'inner',
    ])

    useWidgetValueStore().clearGraph(graph.rootGraph.id)

    expect(getOutputLabels(graph, { node: graph.inputNode, slot: 0 })).toEqual(
      [],
    )
  })

  it.for(['reorder', 'remove'])(
    'keeps the name editor from targeting another input after $0',
    (edit) => {
      const graph = createTestSubgraph({
        inputs: [
          { name: 'first', type: 'CLIP' },
          { name: 'second', type: 'CLIP' },
        ],
      })
      const host = createHost()
      openOutputNameField(host, graph, { node: graph.inputNode, slot: 0 })
      const target = useNameFieldStore().target
      assert.exists(target)

      if (edit === 'reorder') reorderSubgraphInputs(graph, [1, 0])
      else graph.removeInput(graph.inputs[0])

      expect(nameFieldValue(graph, target)).toBe(
        edit === 'reorder' ? 'first' : '',
      )
      submitNameField(host, graph, target, 'clip')
      expect(
        graph.inputs.map((_, slot) =>
          getOutputLabels(graph, { node: graph.inputNode, slot }),
        ),
      ).toEqual(edit === 'reorder' ? [[], ['clip']] : [[]])
    },
  )

  it('saves no names for a removed subgraph input', () => {
    const graph = createTestSubgraph({
      inputs: [
        { name: 'kept', type: 'CLIP' },
        { name: 'removed', type: 'CLIP' },
      ],
    })
    const host = createHost()
    const [kept, removed] = graph.inputs
    setOutputName(host, graph, { node: graph.inputNode, slot: 0 }, 'kept')
    setOutputName(host, graph, { node: graph.inputNode, slot: 1 }, 'removed')

    graph.removeInput(removed)

    expect(graph.asSerialisable().extra.outputNames).toEqual({
      [kept.id]: [{ name: 'kept', label: 'kept' }],
    })
  })

  it.for<{
    edit: string
    apply: (graph: Subgraph) => void
    expected: string[][]
  }>([
    {
      edit: 'remove earlier duplicate',
      apply: (graph) => graph.removeInput(graph.inputs[0]),
      expected: [['survivor'], ['suffix']],
    },
    {
      edit: 'remove reserved suffix',
      apply: (graph) => graph.removeInput(graph.inputs[2]),
      expected: [['first'], ['survivor']],
    },
    {
      edit: 'reorder duplicates',
      apply: (graph) => {
        reorderSubgraphInputs(graph, [1, 2, 0])
      },
      expected: [['survivor'], ['suffix'], ['first']],
    },
    {
      edit: 'add reserved suffix',
      apply: (graph) => {
        graph.addInput('clip#2', 'CLIP')
      },
      expected: [['first'], ['survivor'], ['suffix'], []],
    },
  ])(
    'keeps surviving duplicate-named inputs bound after $edit',
    ({ apply, expected }) => {
      const graph = createTestSubgraph({
        inputs: [
          { name: 'clip', type: 'CLIP' },
          { name: 'clip', type: 'CLIP' },
          { name: 'clip#1', type: 'CLIP' },
        ],
      })
      const reader = createTestNode(graph, ['CLIP'])
      const host = createHost()
      setOutputName(host, graph, { node: graph.inputNode, slot: 0 }, 'first')
      setOutputName(host, graph, { node: graph.inputNode, slot: 2 }, 'suffix')
      connectWithHiddenLink(
        host,
        graph,
        { node: graph.inputNode, slot: 1 },
        { node: reader, slot: 0 },
        'survivor',
      )

      apply(graph)

      expect(
        graph.inputs.map((_, slot) =>
          getOutputLabels(graph, { node: graph.inputNode, slot }),
        ),
      ).toEqual(expected)
      const link = inputLink(graph, reader.id, 0)
      assert.exists(link)
      expect(
        isUnboundGetter(
          graph,
          link,
          useLinkPresentationStore().getPresentation(
            graphScopeOf(graph),
            link.id,
          ),
        ),
      ).toBe(false)
    },
  )

  it('names the outputs of labelled hidden links saved before output names, only on the first load', () => {
    const saved = createTestRootGraph()
    const source = createTestNode(saved, [], ['MODEL'])
    const target = createTestNode(saved, ['MODEL'])
    const link = source.connect(0, target, 0)
    assert.exists(link)
    const data = saved.serialize()
    data.extra = {
      linkPresentation: { [String(link.id)]: { hidden: true, label: 'note' } },
    }
    const loaded = createTestRootGraph()

    loaded.configure(data)

    const output = { node: loaded.nodes[0], slot: 0 }
    expect(getOutputLabels(loaded, output)).toEqual(['note'])
    removeOutputName(createHost(), loaded, { ...output, label: 'note' })
    const reloaded = createTestRootGraph()
    reloaded.configure(loaded.serialize())
    expect(
      getOutputLabels(reloaded, { node: reloaded.nodes[0], slot: 0 }),
    ).toEqual([])
  })

  it('converts the links of the given nodes to getters of their outputs, naming unnamed outputs after the slot, in one undo step', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL', 'CLIP'])
    const other = createTestNode(graph, [], ['MODEL'])
    const targets = Array.from({ length: 4 }, () =>
      createTestNode(graph, ['MODEL', 'CLIP']),
    )
    const scope = graphScopeOf(graph)
    const store = useLinkPresentationStore()
    source.connect(0, targets[0], 0)
    setOutputName(createHost(), graph, { node: source, slot: 1 }, 'text')
    connectWithHiddenLink(
      createHost(),
      graph,
      { node: source, slot: 1 },
      { node: targets[1], slot: 1 },
      'text',
    )
    source.connect(1, targets[2], 1)
    other.connect(0, targets[3], 0)
    const events: string[] = []

    expect(
      convertOutputsToNamedLinks(createHost(events), graph, [source]),
    ).toBe(true)

    const presentationInto = (index: number, slot: number) => {
      const link = inputLink(graph, targets[index].id, slot)
      assert.exists(link)
      return store.getPresentation(scope, link.id)
    }
    expect([
      presentationInto(0, 0),
      presentationInto(1, 1),
      presentationInto(2, 1),
      presentationInto(3, 0),
    ]).toEqual([
      { hidden: true, label: 'output_0' },
      { hidden: true, label: 'text' },
      { hidden: true, label: 'text' },
      undefined,
    ])
    expect(getOutputLabels(graph, { node: source, slot: 0 })).toEqual([
      'output_0',
    ])
    expect(getOutputLabels(graph, { node: other, slot: 0 })).toEqual([])
    expect(events).toEqual(['before', 'after'])
    expect(
      convertOutputsToNamedLinks(createHost(), graph, [source, targets[0]]),
    ).toBe(false)
  })

  it('rebinds a name taken by another same-type output, moving its named links in one undo step', () => {
    const graph = new LGraph()
    const [first, second, third] = [1, 2, 3].map((n) =>
      createTestNode(graph, [], ['CLIP'], `Loader ${n}`),
    )
    const encoders = [1, 2, 3, 4].map((n) =>
      createTestNode(graph, ['CLIP'], [], `Encode ${n}`),
    )
    const host = createHost()
    setOutputName(host, graph, { node: first, slot: 0 }, 'clip_one')
    setOutputName(host, graph, { node: second, slot: 0 }, 'clip_the_second')
    encoders.forEach((encoder, index) =>
      connectWithHiddenLink(
        host,
        graph,
        { node: index < 2 ? first : second, slot: 0 },
        { node: encoder, slot: 0 },
      ),
    )
    const events: string[] = []

    setOutputName(
      createHost(events),
      graph,
      { node: third, slot: 0 },
      'clip_one',
    )

    const scope = graphScopeOf(graph)
    expect(
      encoders.map((encoder) => {
        const link = inputLink(graph, encoder.id, 0)
        return (
          link && {
            origin: link.origin_id,
            presentation: useLinkPresentationStore().getPresentation(
              scope,
              link.id,
            ),
          }
        )
      }),
    ).toEqual([
      { origin: third.id, presentation: { hidden: true, label: 'clip_one' } },
      { origin: third.id, presentation: { hidden: true, label: 'clip_one' } },
      {
        origin: second.id,
        presentation: { hidden: true, label: 'clip_the_second' },
      },
      {
        origin: second.id,
        presentation: { hidden: true, label: 'clip_the_second' },
      },
    ])
    expect(
      [first, second, third].map((node) => nameOf(graph, node, 0)),
    ).toEqual([undefined, 'clip_the_second', 'clip_one'])
    expect(first.outputs[0].links ?? []).toEqual([])
    expect(events).toEqual(['before', 'after'])
  })

  it('offers a target output the same-type names other outputs hold with getters, and makes it the setter of one with its hidden links in one undo step', () => {
    const graph = new LGraph()
    const original = createTestNode(graph, [], ['CLIP'], 'Loader')
    setOutputName(createHost(), graph, { node: original, slot: 0 }, 'clip_one')
    const holder = original.clone()
    assert.exists(holder)
    graph.add(holder)
    const modelHolder = createTestNode(graph, [], ['MODEL'], 'Model')
    const sampler = createTestNode(graph, ['MODEL'], [], 'Sampler')
    connectWithHiddenLink(
      createHost(),
      graph,
      { node: modelHolder, slot: 0 },
      { node: sampler, slot: 0 },
    )
    const target = createTestNode(graph, [], ['MODEL', 'CLIP'], 'Target')
    const encoders = [1, 2].map((n) =>
      createTestNode(graph, ['CLIP'], [], `Encode ${n}`),
    )
    for (const encoder of encoders)
      connectWithHiddenLink(
        createHost(),
        graph,
        { node: holder, slot: 0 },
        { node: encoder, slot: 0 },
      )
    const events: string[] = []
    const makeSetterOption = getSlotLinkOptions(
      createHost(events),
      graph,
      { node: target, slot: 1, direction: 'output' },
      { goTo: vi.fn() },
    ).find(({ id }) => id === 'makeSetter')

    expect(labels(makeSetterOption?.submenu)).toEqual([
      `clip_one#1 (Loader #${holder.id})`,
    ])

    makeSetterOption?.submenu?.[0].action?.()

    expect(
      encoders.map((encoder) => inputLink(graph, encoder.id, 0)?.origin_id),
    ).toEqual([target.id, target.id])
    expect(
      [original, holder, target].map(
        (node) => node.serialize().properties?.outputNames,
      ),
    ).toEqual([
      { output_0: [{ name: 'clip_one', label: 'clip_one' }] },
      undefined,
      { output_1: [{ name: 'clip_one#1', label: 'clip_one#1' }] },
    ])
    expect(events).toEqual(['before', 'after'])
  })

  it('leads the slot link section with Go to Setter on a getter and Getters grouped by name on its output, beside the plain links', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['CLIP'], 'Loader')
    const [first, second, third, plain] = [1, 2, 3, 4].map((n) =>
      createTestNode(graph, ['CLIP'], [], `Encode ${n}`),
    )
    const output = { node: source, slot: 0 }
    setOutputName(createHost(), graph, output, 'clip_b')
    connectWithHiddenLink(createHost(), graph, output, { node: first, slot: 0 })
    connectWithHiddenLink(createHost(), graph, output, { node: third, slot: 0 })
    setOutputName(createHost(), graph, output, 'clip_a')
    connectWithHiddenLink(
      createHost(),
      graph,
      output,
      { node: second, slot: 0 },
      'clip_a',
    )
    source.connect(0, plain, 0)
    const goTo = vi.fn()
    const options = (node: LGraphNode, direction: 'input' | 'output') =>
      getSlotLinkOptions(
        createHost(),
        graph,
        { node, slot: 0, direction },
        { goTo },
      )
    const section = (node: LGraphNode, direction: 'input' | 'output') =>
      options(node, direction).map(({ id, label, submenu }) =>
        submenu ? { [`${id}: ${label}`]: labels(submenu) } : `${id}: ${label}`,
      )

    expect(section(source, 'output').slice(0, 4)).toEqual([
      {
        'goToGetters: Getters': [
          { clip_a: [`Encode 2 #${second.id}`] },
          { clip_b: [`Encode 1 #${first.id}`, `Encode 3 #${third.id}`] },
        ],
      },
      `goToLinkedNode: Go to Encode 4 #${plain.id}`,
      'hideSlotLinks: Hide Links',
      'disconnectSlotLinks: Disconnect Links',
    ])
    second.title = 'Conditioning text encoder for the model'
    expect(
      options(source, 'output')[0].submenu?.[0].submenu?.[0],
    ).toMatchObject({
      label: 'Conditioning text encoder for the model',
      detail: `#${second.id}`,
    })
    expect(section(first, 'input').slice(0, 3)).toEqual([
      'goToSetter: Go to Setter',
      'showSlotLinks: Show Link',
      'disconnectSlotLinks: Disconnect Links',
    ])
    expect(section(plain, 'input').slice(0, 1)).toEqual([
      `goToLinkedNode: Go to Loader #${source.id}`,
    ])

    options(first, 'input')[0].action?.()

    expect(goTo).toHaveBeenCalledWith(
      { nodeId: first.id, slot: 0, direction: 'input' },
      source.id,
    )
  })

  it('draws a nametag at a named output only while no hidden link shows its name', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const target = createTestNode(graph, ['MODEL'])
    const output = { node: source, slot: 0 }
    setOutputName(createHost(), graph, output, 'backbone')
    const tagged = badgeTextCalls(graph)

    connectWithHiddenLink(createHost(), graph, output, {
      node: target,
      slot: 0,
    })

    expect([tagged, badgeTextCalls(graph)]).toEqual([
      ['backbone'],
      ['backbone', 'backbone'],
    ])
  })

  it('disconnects the getters of a removed name, like deleting a Set node, and keeps the getters of its other names', () => {
    const graph = new LGraph()
    const source = createTestNode(graph, [], ['MODEL'])
    const [a, b] = [1, 2].map(() => createTestNode(graph, ['MODEL']))
    const host = createHost()
    const output = { node: source, slot: 0 }
    connectWithHiddenLink(host, graph, output, { node: a, slot: 0 }, 'alpha')
    connectWithHiddenLink(host, graph, output, { node: b, slot: 0 }, 'beta')

    removeOutputName(host, graph, { ...output, label: 'alpha' })

    expect([
      inputLink(graph, a.id, 0)?.origin_id,
      inputLink(graph, b.id, 0)?.origin_id,
      badgeTextCalls(graph),
      outlinedBadgeTexts(graph),
    ]).toEqual([undefined, source.id, ['beta', 'beta'], new Set()])
  })

  it('rebinds a name to an output without a slot name, disconnecting getters that would connect its node to itself', () => {
    const graph = new LGraph()
    const holder = createTestNode(graph, [], ['CLIP'], 'Holder')
    const reroute = createTestNode(graph, ['CLIP'], ['CLIP'], 'Reroute')
    reroute.outputs[0].name = ''
    const encoder = createTestNode(graph, ['CLIP'], [], 'Encode')
    const host = createHost()
    setOutputName(host, graph, { node: holder, slot: 0 }, 'clip')
    for (const target of [reroute, encoder])
      connectWithHiddenLink(
        host,
        graph,
        { node: holder, slot: 0 },
        { node: target, slot: 0 },
      )

    setOutputName(host, graph, { node: reroute, slot: 0 }, 'clip')

    expect(
      [reroute, encoder].map((node) => inputLink(graph, node.id, 0)?.origin_id),
    ).toEqual([undefined, reroute.id])
    expect([holder, reroute].map((node) => nameOf(graph, node))).toEqual([
      undefined,
      'clip',
    ])
  })

  it.for(['Reroute', 'PrimitiveNode'])(
    'keeps a %s out of named links: it is never named, offered, or converted',
    (type) => {
      const graph = new LGraph()
      const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
      const blocked = createTestNode(graph, ['CLIP'], ['CLIP'], 'Blocked')
      blocked.type = type
      const encoder = createTestNode(graph, ['CLIP'], [], 'Encode')
      const host = createHost()
      setOutputName(host, graph, { node: loader, slot: 0 }, 'clip')
      setOutputName(host, graph, { node: blocked, slot: 0 }, 'clip')
      setOutputName(host, graph, { node: blocked, slot: 0 }, 'other')
      blocked.connect(0, encoder, 0)
      loader.connect(0, blocked, 0)

      expect(convertOutputsToNamedLinks(host, graph, [blocked])).toBe(false)
      convertOutputsToNamedLinks(host, graph, [loader])

      expect([loader, blocked].map((node) => nameOf(graph, node))).toEqual([
        'clip',
        undefined,
      ])
      expect(
        useLinkPresentationStore().getPresentation(
          graphScopeOf(graph),
          inputLink(graph, blocked.id, 0)!.id,
        ),
      ).toBeUndefined()
      expect(pickerLabels(graph, encoder, 'input')).toEqual([
        'clip (Loader #1)',
      ])
      expect(
        getSlotLinkOptions(
          host,
          graph,
          { node: blocked, slot: 0, direction: 'output' },
          { goTo: vi.fn() },
        ).map(({ id }) => id),
      ).not.toContain('nameOutput')
    },
  )

  it.for(['Reroute', 'PrimitiveNode'])(
    'refuses a shift-drop of a getter onto a %s, leaving it bound to its setter',
    (type) => {
      const graph = new LGraph()
      const loader = createTestNode(graph, [], ['CLIP'], 'Loader')
      const blocked = createTestNode(graph, ['CLIP'], ['CLIP'], 'Blocked')
      blocked.type = type
      blocked.pos = [0, 400]
      blocked.updateArea()
      const encoder = createTestNode(graph, ['CLIP'], [], 'Encode')
      const host = createHost()
      setOutputName(host, graph, { node: loader, slot: 0 }, 'clip')
      connectWithHiddenLink(
        host,
        graph,
        { node: loader, slot: 0 },
        { node: encoder, slot: 0 },
      )
      const connector = new LinkConnector(() => {})

      connector.moveOutputLink(graph, loader, loader.outputs[0])
      connector.dropLinks(
        graph,
        createMockCanvasPointerEvent(
          blocked.pos[0] + blocked.size[0] - 8,
          blocked.pos[1] + 16,
        ),
      )

      expect(inputLink(graph, encoder.id, 0)?.origin_id).toBe(loader.id)
      expect(nameOf(graph, loader)).toBe('clip')
    },
  )

  it('keeps the name on an output while a link showing it stays behind after a shift-drop', () => {
    const graph = new LGraph()
    const from = createTestNode(graph, [], ['CLIP'], 'From')
    const relay = createTestNode(graph, ['CLIP'], ['CLIP'], 'Relay')
    relay.pos = [0, 400]
    relay.updateArea()
    const encoder = createTestNode(graph, ['CLIP'], [], 'Encode')
    const host = createHost()
    setOutputName(host, graph, { node: from, slot: 0 }, 'clip')
    for (const target of [relay, encoder])
      connectWithHiddenLink(
        host,
        graph,
        { node: from, slot: 0 },
        { node: target, slot: 0 },
      )
    const connector = new LinkConnector(() => {})

    connector.moveOutputLink(graph, from, from.outputs[0])
    connector.dropLinks(
      graph,
      createMockCanvasPointerEvent(
        relay.pos[0] + relay.size[0] - 8,
        relay.pos[1] + 16,
      ),
    )

    expect(
      [relay, encoder].map((node) => inputLink(graph, node.id, 0)?.origin_id),
    ).toEqual([from.id, relay.id])
    expect([from, relay].map((node) => nameOf(graph, node))).toEqual([
      'clip',
      undefined,
    ])
  })

  it.for([
    {
      dragged: 'the output slot',
      links: 'all' as const,
      origins: ['to', 'to', 'to'],
      names: [[], ['clip_one', 'mine']],
    },
    {
      dragged: 'the name badge',
      links: [0, 1],
      origins: ['to', 'to', 'from'],
      names: [['mine'], ['clip_one']],
    },
    {
      dragged: 'a labelled link badge',
      links: [2],
      origins: ['from', 'from', 'to'],
      names: [['clip_one'], ['mine']],
    },
  ])(
    'shift-dragging $dragged to another output moves those links and the name they show',
    ({ links, origins, names }) => {
      const graph = new LGraph()
      const from = createTestNode(graph, [], ['CLIP'], 'From')
      const to = createTestNode(graph, [], ['CLIP'], 'To')
      to.pos = [0, 400]
      to.updateArea()
      const encoders = [0, 1, 2].map((n) =>
        createTestNode(graph, ['CLIP'], [], `Encode ${n}`),
      )
      const host = createHost()
      setOutputName(host, graph, { node: from, slot: 0 }, 'clip_one')
      for (const encoder of encoders)
        connectWithHiddenLink(
          host,
          graph,
          { node: from, slot: 0 },
          { node: encoder, slot: 0 },
        )
      const linkIds = encoders.map((encoder) => {
        const link = inputLink(graph, encoder.id, 0)
        assert.exists(link)
        return link.id
      })
      renameNamedLinks(host, graph, [linkIds[2]], 'mine')
      const connector = new LinkConnector(() => {})

      connector.moveOutputLink(
        graph,
        from,
        from.outputs[0],
        links === 'all' ? undefined : links.map((index) => linkIds[index]),
      )
      connector.dropLinks(
        graph,
        createMockCanvasPointerEvent(
          to.pos[0] + to.size[0] / 2,
          to.pos[1] + 16,
        ),
      )

      expect(
        encoders.map((encoder) => {
          const origin = inputLink(graph, encoder.id, 0)?.origin_id
          return origin === to.id ? 'to' : origin === from.id ? 'from' : origin
        }),
      ).toEqual(origins)
      expect(
        [from, to].map((node) => getOutputLabels(graph, { node, slot: 0 })),
      ).toEqual(names)
    },
  )
})
