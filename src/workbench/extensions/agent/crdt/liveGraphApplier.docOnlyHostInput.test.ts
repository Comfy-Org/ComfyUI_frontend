import { OPAQUE_WIDGETS_KEY, nodesMap } from '@comfyorg/comfy-multi-player'
import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { followedDoc } from './__fixtures__/followedDoc'
import { readDocPromotedWidgets } from './agentSubgraphDefinitions'
import { LiveGraphApplier } from './liveGraphApplier'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

const HOST_ID = 68

function buildHost(interiorOnly: readonly string[] = []) {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    inputs: [
      { name: 'seed', type: 'INT' },
      { name: 'steps', type: 'INT' },
    ],
  })
  const interior = new LGraphNode('Interior')
  for (const [name, value] of [
    ['seed', 1],
    ['steps', 20],
    ...interiorOnly.map((name) => [name, 0] as const),
  ] as const) {
    const input = interior.addInput(name, 'INT')
    input.widget = { name }
    interior.addWidget('number', name, value, () => {})
  }
  subgraph.add(interior)
  for (const name of ['seed', 'steps']) {
    const slot = subgraph.inputNode.slots.find((s) => s.name === name)
    const target = interior.inputs.find((input) => input.name === name)
    if (!slot || !target) throw new Error(`fixture lacks ${name}`)
    slot.connect(target, interior)
  }
  const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
  graph.add(host)
  return { graph, host, interior }
}

function mintHostDocWithExtraInput(
  host: SubgraphNode,
  docNames: string[],
  linkedInDoc: readonly string[] = [],
) {
  const definition = host.subgraph.asSerialisable()
  const template = definition.inputs?.[0]
  if (!template) throw new Error('definition has no inputs')
  definition.inputs = docNames.map(
    (name) =>
      definition.inputs?.find((input) => input.name === name) ?? {
        ...template,
        id: `doc-only-${name}`,
        name,
        label: name,
        linkIds: [],
      },
  )
  for (const input of definition.inputs)
    if (linkedInDoc.includes(input.name)) input.linkIds = [999]
  return followedDoc(
    {
      nodes: [
        {
          id: HOST_ID,
          type: host.type,
          inputs: docNames.map((name) => ({
            name,
            type: 'INT',
            link: null,
            widget: { name },
          })),
          widgets_values: docNames.map(() => 0),
        },
      ],
      links: [],
      definitions: { subgraphs: [definition] },
    },
    { types: {} },
  )
}

function writeHostArray(
  minted: ReturnType<typeof mintHostDocWithExtraInput>,
  values: number[],
) {
  const { doc, collector } = minted
  collector.take()
  const docNode = nodesMap(doc).get(String(HOST_ID))
  if (!docNode) throw new Error('host was not seeded')
  const stored = docNode.get(OPAQUE_WIDGETS_KEY)
  const next = stored instanceof Y.Array ? Y.Array.from(values) : values
  doc.transact(() => docNode.set(OPAQUE_WIDGETS_KEY, next))
  return collector.take()
}

/** A widget callback that promotes `name` on its first call, then always throws. */
function promoteOnceThenThrow(
  host: SubgraphNode,
  interior: LGraphNode,
  name: string,
) {
  return () => {
    if (!host.subgraph.inputs.some((input) => input.name === name)) {
      const slot = host.subgraph.addInput(name, 'INT')
      const target = interior.inputs.find((input) => input.name === name)
      if (!target) throw new Error(`fixture lacks ${name}`)
      slot.connect(target, interior)
    }
    throw new Error('steps callback failed')
  }
}

function applyHostArray(
  graph: LGraph,
  minted: ReturnType<typeof mintHostDocWithExtraInput>,
  values: (number | string)[],
) {
  const { doc, collector } = minted
  collector.take()
  const docNode = nodesMap(doc).get(String(HOST_ID))
  if (!docNode) throw new Error('host was not seeded')
  const stored = docNode.get(OPAQUE_WIDGETS_KEY)
  const next = stored instanceof Y.Array ? Y.Array.from(values) : values
  doc.transact(() => docNode.set(OPAQUE_WIDGETS_KEY, next))
  return new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
    doc,
    collector.take(),
    { actor: 'agent:test', opIds: ['op-1'] },
  )
}

function setDocProxyWidgets(
  minted: ReturnType<typeof mintHostDocWithExtraInput>,
  proxyWidgets: string[][],
) {
  const docNode = nodesMap(minted.doc).get(String(HOST_ID))
  if (!docNode) throw new Error('host was not seeded')
  minted.doc.transact(() => docNode.set('properties', { proxyWidgets }))
}

function hostValue(host: SubgraphNode, name: string): unknown {
  return host.widgets.find((widget) => widget.name === name)?.value
}

describe('LiveGraphApplier host value array with an input only the document promotes', () => {
  it('places the live inputs by document name instead of refusing the array', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])
    expect(readDocPromotedWidgets(minted.doc, String(HOST_ID))).toMatchObject({
      promotedNames: ['seed', 'noise_seed', 'steps'],
    })

    const outcome = applyHostArray(graph, minted, [42, 7, 35])

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(35)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('counts a frame failure when a placed value is rolled back by its callback', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])
    const steps = host.widgets.find((widget) => widget.name === 'steps')
    assert.exists(steps)
    steps.callback = () => {
      throw new Error('steps callback failed')
    }

    const outcome = applyHostArray(graph, minted, [42, 7, 35])

    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(outcome).toMatchObject({ failureCount: 1 })
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'steps callback failed' }),
      expect.objectContaining({ errorType: 'agent_graph_apply_failed' }),
    )
  })

  it('keeps an equal-length rolled-back write out of the frame failure count', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, ['seed', 'steps'])
    const steps = host.widgets.find((widget) => widget.name === 'steps')
    assert.exists(steps)
    steps.callback = () => {
      throw new Error('steps callback failed')
    }

    const outcome = applyHostArray(graph, minted, [42, 35])

    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'steps callback failed' }),
      expect.objectContaining({ errorType: 'agent_graph_apply_failed' }),
    )
  })

  it('keeps counting the failure on retry when the failing callback promoted the document-only input', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host, interior } = buildHost(['noise_seed'])
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])
    const steps = host.widgets.find((widget) => widget.name === 'steps')
    assert.exists(steps)
    steps.callback = promoteOnceThenThrow(host, interior, 'noise_seed')
    const changes = writeHostArray(minted, [42, 7, 35])
    const applier = new LiveGraphApplier({ getGraph: () => graph })
    const context = { actor: 'agent:test', opIds: ['op-1'] }

    const first = applier.applyChanges(minted.doc, changes, context)
    expect(first).toMatchObject({ failureCount: 1 })
    expect(host.inputs.map((input) => input.name)).toContain('noise_seed')

    const retry = applier.applyChanges(minted.doc, changes, context)

    expect(retry.failureCount).toBeGreaterThan(0)
    expect(hostValue(host, 'steps')).toBe(20)
  })

  it('still refuses an array whose length matches neither the live nor the document names', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])

    applyHostArray(graph, minted, [42, 7, 35, 9])

    expect(hostValue(host, 'seed')).toBe(1)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'carries 4 opaque widget values for 2 promoted widgets',
        ),
      }),
      expect.objectContaining({
        errorType: 'agent_graph_host_widgets_mismatch',
      }),
    )
  })

  it('reports the value kinds and legacy proxy entries of an array longer than the names', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, ['seed', 'steps'])
    setDocProxyWidgets(minted, [
      ['999', 'seed'],
      ['999', 'control_after_generate'],
      ['999', 'steps'],
    ])

    applyHostArray(graph, minted, [42, 'randomize', 35])

    expect(hostValue(host, 'seed')).toBe(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'carries 3 opaque widget values for 2 promoted widgets',
        ),
      }),
      expect.objectContaining({
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          docNamedRefusal: 'doc_names_length_differs',
          proxyPairing: 'proxy_positions_differ',
          docValueKinds: ['number', 'control', 'number'],
          docProxyWidgetCount: 3,
        }),
      }),
    )
    const reported = vi
      .mocked(reportError)
      .mock.calls.find(
        ([, options]) =>
          options.errorType === 'agent_graph_host_widgets_mismatch',
      )
    expect(JSON.stringify(reported?.[1])).not.toContain('randomize')
  })

  // FRONT-5458, https://github.com/Comfy-Org/ComfyUI_frontend/pull/25973#discussion_r5038585161
  it('keeps the refusal reason when a long value array would exhaust the diagnostic budget', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, ['seed', 'steps'])

    applyHostArray(
      graph,
      minted,
      Array.from({ length: 200 }, (_, index) => 987_000 + index),
    )

    expect(hostValue(host, 'seed')).toBe(1)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'carries 200 opaque widget values for 2 promoted widgets',
        ),
      }),
      expect.objectContaining({
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          actual: 200,
          docNamedRefusal: 'doc_names_length_differs',
          docValueKinds: [...Array<string>(16).fill('number'), '+184'],
        }),
      }),
    )
    const reported = vi
      .mocked(reportError)
      .mock.calls.find(
        ([, options]) =>
          options.errorType === 'agent_graph_host_widgets_mismatch',
      )
    expect(JSON.stringify(reported?.[1])).not.toContain('987')
  })

  it('refuses a stale slot sharing its name with a linked declaration', () => {
    const { graph, host } = buildHost()
    host.subgraph.addInput('noise_seed', 'INT')
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])
    host.subgraph.addInput('noise_seed', 'INT')
    const sink = new LGraphNode('Sink')
    const target = sink.addInput('input', 'INT')
    host.subgraph.add(sink)
    host.subgraph.inputs.at(-1)!.connect(target, sink)
    applyHostArray(graph, minted, [42, 7, 35])
    expect(hostValue(host, 'seed')).toBe(1)
    expect(hostValue(host, 'steps')).toBe(20)
  })

  it('steps over a stale slot both sides declare with no boundary link', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    host.subgraph.addInput('noise_seed', 'INT')
    const minted = mintHostDocWithExtraInput(host, [
      'seed',
      'noise_seed',
      'steps',
    ])

    const outcome = applyHostArray(graph, minted, [42, 7, 35])

    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(35)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports why the array could not pair by document name', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    host.subgraph.addInput('noise_seed', 'INT')
    const minted = mintHostDocWithExtraInput(
      host,
      ['seed', 'noise_seed', 'steps'],
      ['noise_seed'],
    )

    applyHostArray(graph, minted, [42, 7, 35])

    expect(hostValue(host, 'seed')).toBe(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'carries 3 opaque widget values for 2 promoted widgets',
        ),
      }),
      expect.objectContaining({
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          docNamedRefusal: 'extra_name_declared_live',
          hasFrameDoc: true,
          onRootGraph: true,
          docTypeMatches: true,
          docNames: 'read',
          docPromotedCount: 3,
          livePromotedCount: 2,
          liveDeclaredCount: 3,
          docOnlyCount: 1,
          docOnlyDeclaredLiveCount: 1,
          liveMissingFromDocCount: 0,
        }),
      }),
    )
    const reported = vi
      .mocked(reportError)
      .mock.calls.find(
        ([, options]) =>
          options.errorType === 'agent_graph_host_widgets_mismatch',
      )
    expect(String(reported?.[0])).not.toContain('noise_seed')
    expect(JSON.stringify(reported?.[1])).not.toContain('noise_seed')
  })
})

describe('LiveGraphApplier host value array paired by legacy proxyWidgets position', () => {
  function mismatchReported() {
    return vi
      .mocked(reportError)
      .mock.calls.some(
        ([, options]) =>
          options.errorType === 'agent_graph_host_widgets_mismatch',
      )
  }

  it.for([
    {
      names: ['steps', 'seed'],
      proxies: ['seed', 'steps', 'preview'],
      values: [50, 35, ''],
    },
    {
      names: ['seed', 'steps'],
      proxies: ['seed', 'control_after_generate', 'steps'],
      values: [42, 50, 35],
    },
  ])(
    'refuses conflicting declared and proxy positions for $names',
    ({ names, proxies, values }) => {
      vi.mocked(reportError).mockClear()
      const { graph, host, interior } = buildHost()
      const minted = mintHostDocWithExtraInput(host, names)
      setDocProxyWidgets(
        minted,
        proxies.map((name) => [String(interior.id), name]),
      )
      applyHostArray(graph, minted, values)
      expect(hostValue(host, 'seed')).toBe(1)
      expect(hostValue(host, 'steps')).toBe(20)
      expect(mismatchReported()).toBe(true)
    },
  )

  it('accepts unique input names when both orders agree', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host } = buildHost()
    const minted = mintHostDocWithExtraInput(host, ['seed', 'steps'])
    setDocProxyWidgets(minted, [
      ['-1', 'seed'],
      ['-1', 'steps'],
      ['-1', 'preview'],
    ])
    applyHostArray(graph, minted, [42, 35, ''])
    expect(hostValue(host, 'seed')).toBe(42)
    expect(hostValue(host, 'steps')).toBe(35)
    expect(mismatchReported()).toBe(false)
  })

  it('refuses with proxy_positions_differ when a live input has no proxyWidgets entry', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host, interior } = buildHost()
    const id = String(interior.id)
    const minted = mintHostDocWithExtraInput(host, ['seed', 'steps'])
    setDocProxyWidgets(minted, [
      [id, 'seed'],
      [id, 'control_after_generate'],
      [id, 'cfg'],
    ])

    applyHostArray(graph, minted, [42, 'randomize', 35])

    expect(hostValue(host, 'seed')).toBe(1)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          proxyPairing: 'proxy_positions_differ',
        }),
      }),
    )
  })

  it('refuses when two proxyWidgets entries name the same interior widget', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host, interior } = buildHost()
    const id = String(interior.id)
    const minted = mintHostDocWithExtraInput(host, ['seed', 'steps'])
    setDocProxyWidgets(minted, [
      [id, 'seed'],
      [id, 'seed'],
      [id, 'steps'],
    ])

    applyHostArray(graph, minted, [42, 43, 35])

    expect(hostValue(host, 'seed')).toBe(1)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(mismatchReported()).toBe(true)
  })

  it('refuses an array longer than the proxyWidgets list', () => {
    vi.mocked(reportError).mockClear()
    const { graph, host, interior } = buildHost()
    const id = String(interior.id)
    const minted = mintHostDocWithExtraInput(host, ['seed', 'steps'])
    setDocProxyWidgets(minted, [
      [id, 'seed'],
      [id, 'steps'],
    ])

    applyHostArray(graph, minted, [42, 35, 7])

    expect(hostValue(host, 'seed')).toBe(1)
    expect(hostValue(host, 'steps')).toBe(20)
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        context: expect.objectContaining({
          proxyPairing: 'values_exceed_proxy_widgets',
        }),
      }),
    )
  })
})
