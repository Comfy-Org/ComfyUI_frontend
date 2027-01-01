import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { describe, expect, it } from 'vitest'

import {
  layerValues,
  moveLayersInto,
  pruneInstances,
  readExecutedOutput,
  removeLocator,
  restoreLayersInto,
  writeExecutedOutput,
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

describe('incremental execution output', () => {
  it('publishes the writing instance result without a sibling result', () => {
    const live: NodeOutputLayers = { shared: {}, instances: {} }
    const image = (filename: string): NodeExecutionOutput => ({
      images: [{ filename, type: 'output' }],
    })
    writeExecutedOutput(live, interior, firstRun, image('a.png'), {}, () => [])
    writeExecutedOutput(live, interior, secondRun, image('b.png'), {}, () => [])

    writeExecutedOutput(
      live,
      interior,
      firstRun,
      image('c.png'),
      { merge: true },
      () => [],
    )

    const expected = {
      images: [
        { filename: 'a.png', type: 'output' },
        { filename: 'c.png', type: 'output' },
      ],
    }
    expect(live.instances[interior]?.[firstRun]).toEqual(expected)
    expect(live.shared[interior]).toEqual(expected)
    expect(live.instances[interior]?.[secondRun]).toEqual(image('b.png'))
  })
})

describe('shared uploaded input previews', () => {
  it('keeps an image-only stable fallback for hosts added after execution', () => {
    const upload: NodeExecutionOutput = {
      images: [{ filename: 'upload.png', type: 'input' }],
    }
    const live: NodeOutputLayers = { shared: {}, instances: {} }
    writeFromNode(live, interior, upload)
    writeExecutedOutput(
      live,
      interior,
      firstRun,
      {
        images: [{ filename: 'generated.png', type: 'output' }],
        text: ['first'],
      },
      {},
      () => [firstRun, secondRun],
    )

    const fallback = readExecutedOutput(live, interior, thirdRun)

    expect(fallback).toEqual(upload)
    expect(readExecutedOutput(live, interior, thirdRun)).toBe(fallback)
    writeExecutedOutput(
      live,
      interior,
      secondRun,
      { text: ['second'] },
      {},
      () => [],
    )
    expect(readExecutedOutput(live, interior, thirdRun)).toBe(fallback)
    expect(readExecutedOutput(live, interior, secondRun)).toEqual({
      images: upload.images,
      text: ['second'],
    })
  })

  it('does not expose sibling output through an empty instance group', () => {
    const live: NodeOutputLayers = {
      shared: {
        [interior]: { images: [{ type: 'output' }], text: ['sibling'] },
      },
      instances: { [interior]: {} },
    }

    expect(readExecutedOutput(live, interior, thirdRun)).toBeUndefined()
  })

  it('returns the same image-only fallback when a sibling returns text', () => {
    const live: NodeOutputLayers = {
      shared: {
        [interior]: { images: [{ type: 'input' }], text: ['sibling'] },
      },
      instances: { [interior]: {} },
    }

    const fallback = readExecutedOutput(live, interior, thirdRun)

    expect(fallback).toEqual({ images: [{ type: 'input' }] })
    expect(readExecutedOutput(live, interior, thirdRun)).toBe(fallback)
  })

  it('keeps uploaded previews through snapshots and pruning, but not removal or a new upload', () => {
    const upload: NodeExecutionOutput = {
      images: [{ filename: 'old.png', type: 'input' }],
    }
    const live: NodeOutputLayers = { shared: {}, instances: {} }
    writeFromNode(live, interior, upload)
    writeExecutedOutput(
      live,
      interior,
      firstRun,
      { images: [{ type: 'output' }] },
      {},
      () => [],
    )
    const snapshot = structuredClone(live)
    const restored: NodeOutputLayers = { shared: {}, instances: {} }
    restoreLayersInto(restored, snapshot, () => true)
    pruneInstances(restored, () => undefined)

    expect(readExecutedOutput(restored, interior, thirdRun)).toEqual(upload)
    removeLocator(restored, interior)
    expect(readExecutedOutput(restored, interior, thirdRun)).toBeUndefined()

    const replacement: NodeExecutionOutput = {
      images: [{ filename: 'new.png', type: 'input' }],
    }
    writeFromNode(restored, interior, replacement)
    restoreLayersInto(restored, snapshot, () => true)
    writeExecutedOutput(
      restored,
      interior,
      secondRun,
      { images: [{ type: 'output' }] },
      {},
      () => [],
    )
    expect(readExecutedOutput(restored, interior, thirdRun)).toEqual(
      replacement,
    )
  })

  it('drops an old upload when a newer definition write is moved over it', () => {
    const live: NodeOutputLayers = { shared: {}, instances: {} }
    writeFromNode(live, interior, { images: [{ type: 'input' }] })
    writeExecutedOutput(
      live,
      interior,
      firstRun,
      { images: [{ type: 'output' }] },
      {},
      () => [],
    )
    const incoming: NodeOutputLayers = { shared: {}, instances: {} }
    writeFromNode(incoming, interior, { text: ['replacement'] })

    moveLayersInto(live, incoming)
    writeExecutedOutput(
      live,
      interior,
      secondRun,
      { text: ['new result'] },
      {},
      () => [],
    )

    expect(readExecutedOutput(live, interior, thirdRun)).toBeUndefined()
  })
})

function layers(prefix: string): NodeOutputLayers<string> {
  return {
    shared: { [interior]: `${prefix}shared`, [root]: `${prefix}root` },
    instances: {
      [interior]: {
        [firstRun]: `${prefix}first`,
        [secondRun]: `${prefix}second`,
      },
    },
    inputPreviews: {
      [interior]: `${prefix}input`,
      [root]: `${prefix}root-input`,
    },
  }
}

const stash: NodeOutputLayers<string> = {
  shared: { [interior]: 'stashed-shared', [otherInterior]: 'stashed-other' },
  instances: {
    [interior]: { [firstRun]: 'stashed-first', [thirdRun]: 'stashed-third' },
  },
  inputPreviews: { [interior]: 'stashed-input' },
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
