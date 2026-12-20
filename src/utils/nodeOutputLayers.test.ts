import { describe, expect, it } from 'vitest'

import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import {
  layerValues,
  moveLayersInto,
  pruneInstances,
  removeLocator,
  restoreLayersInto,
  writeFromExecution,
  writeFromNode,
} from './nodeOutputLayers'
import type { NodeOutputLayers } from './nodeOutputUtil'

const subgraphId = '11111111-1111-4111-8111-111111111111'
const interior = createNodeLocatorId(subgraphId, toNodeId(10))
const otherInterior = createNodeLocatorId(subgraphId, toNodeId(11))
const root = createNodeLocatorId(null, toNodeId(1))
const firstRun = createNodeExecutionId([toNodeId(5), toNodeId(10)])
const secondRun = createNodeExecutionId([toNodeId(6), toNodeId(10)])
const thirdRun = createNodeExecutionId([toNodeId(7), toNodeId(10)])

function layers(prefix: string): NodeOutputLayers<string> {
  return {
    shared: { [interior]: `${prefix}shared`, [root]: `${prefix}root` },
    instances: {
      [interior]: {
        [firstRun]: `${prefix}first`,
        [secondRun]: `${prefix}second`,
      },
    },
  }
}

const stash: NodeOutputLayers<string> = {
  shared: { [interior]: 'stashed-shared', [otherInterior]: 'stashed-other' },
  instances: {
    [interior]: { [firstRun]: 'stashed-first', [thirdRun]: 'stashed-third' },
  },
}

describe('nodeOutputLayers mutations', () => {
  const cases: {
    name: string
    added: string[]
    mutate: (live: NodeOutputLayers<string>) => string[]
  }[] = [
    {
      name: 'writeFromExecution on an interior locator',
      added: ['x', 'y'],
      mutate: (live) =>
        writeFromExecution(live, interior, firstRun, 'x', () => 'y'),
    },
    {
      name: 'writeFromExecution on a root locator',
      added: ['x'],
      mutate: (live) =>
        writeFromExecution(live, root, firstRun, 'x', () => 'y'),
    },
    {
      name: 'writeFromNode',
      added: ['x'],
      mutate: (live) => writeFromNode(live, interior, 'x'),
    },
    {
      name: 'removeLocator',
      added: [],
      mutate: (live) => removeLocator(live, interior),
    },
    {
      name: 'pruneInstances',
      added: [],
      mutate: (live) =>
        pruneInstances(live, (id) => (id === firstRun ? interior : undefined)),
    },
    {
      name: 'moveLayersInto',
      added: layerValues(layers('moved-')),
      mutate: (live) => moveLayersInto(live, layers('moved-')),
    },
    {
      name: 'restoreLayersInto',
      added: layerValues(stash),
      mutate: (live) =>
        restoreLayersInto(live, structuredClone(stash), () => true),
    },
  ]

  it.for(cases)(
    '$name keeps or returns each value exactly once',
    ({ added, mutate }) => {
      const live = layers('live-')
      const held = layerValues(live)

      const returned = mutate(live)

      const accounted = [...layerValues(live), ...returned]
      const expected = [...held, ...added]
      expect(accounted).toEqual(expect.arrayContaining(expected))
      expect(accounted).toHaveLength(expected.length)
    },
  )
})
