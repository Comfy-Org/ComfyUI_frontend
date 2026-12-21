import { noop } from 'es-toolkit'
import { describe, expect, it } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'

import {
  beginPromptBuild,
  getPromptBuildCount,
  recordVirtualNodeFailure,
  virtualNodeFailureSince,
} from './promptBuildState'

const node = { id: '1', type: 'PresetText|pysssss' }
const thrown = new Error('missing preset')

function buildThatThrows(graph: LGraph, error: unknown = thrown) {
  recordVirtualNodeFailure(graph, beginPromptBuild(graph), error, node)
}

describe(virtualNodeFailureSince, () => {
  it.for<{
    when: string
    before?: (graph: LGraph) => void
    since: (graph: LGraph) => void
    error?: unknown
    expected?: typeof node
  }>([
    {
      when: 'the one build since threw the error',
      since: buildThatThrows,
      expected: node,
    },
    {
      when: 'another graph threw the same error meanwhile',
      since: (graph) => {
        buildThatThrows(graph)
        buildThatThrows(new LGraph())
      },
      expected: node,
    },
    {
      when: 'the one build since threw another error',
      since: (graph) => buildThatThrows(graph, new Error('other')),
    },
    {
      when: 'the build since threw a string',
      since: (graph) => buildThatThrows(graph, 'missing preset'),
      error: 'missing preset',
    },
    {
      when: 'only a build before the count threw the error',
      before: buildThatThrows,
      since: beginPromptBuild,
    },
    {
      when: 'a nested build began before the outer build threw',
      since: (graph) => {
        const outer = beginPromptBuild(graph)
        beginPromptBuild(graph)
        recordVirtualNodeFailure(graph, outer, thrown, node)
      },
    },
  ])('when $when', ({ before = noop, since, error = thrown, expected }) => {
    const graph = new LGraph()
    before(graph)
    const countBefore = getPromptBuildCount(graph)

    since(graph)

    expect(virtualNodeFailureSince(graph, countBefore, error)).toEqual(expected)
  })
})
