import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fromPartial } from '@total-typescript/shoehorn'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  createPromotedMediaRuntime,
  seedMediaNodeDefs,
} from '@/platform/workflowErrors/missingMedia/__fixtures__/promotedMedia'
import { scanNodeMediaCandidates } from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'

import { markDeletedAssetsAsMissingMedia } from '@/platform/assets/integration/markDeletedAssetsAsMissingMedia'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

vi.mock(import('@/platform/workflowErrors/missingMedia/missingMediaScan'), {
  spy: true,
})
const mockScanNodeMediaCandidates = vi.mocked(scanNodeMediaCandidates)

const ROOT_GRAPH_ID = toRootGraphId('3a6f2d8e-1b4c-4e7a-9f0d-2c5b8e1a7d3f')

function makeGraph(nodes: object[]): LGraph {
  return fromPartial<LGraph>({ id: ROOT_GRAPH_ID, nodes: fromPartial(nodes) })
}

describe('FE-230 markDeletedAssetsAsMissingMedia', () => {
  beforeEach(() => {
    seedMediaNodeDefs()
    mockScanNodeMediaCandidates.mockReturnValue([])
  })

  it('adds missing-media candidates only for widgets whose value is in the deleted set', () => {
    const node = {
      id: 1,
      type: 'LoadImage',
      widgets: [
        { name: 'image', value: 'sub/foo.png [output]' },
        { name: 'mask', value: 'unrelated.png' },
      ],
    }
    mockScanNodeMediaCandidates.mockReturnValue([
      {
        nodeId: '1',
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'sub/foo.png [output]',
        isMissing: undefined,
      },
      {
        nodeId: '1',
        nodeType: 'LoadImage',
        widgetName: 'mask',
        mediaType: 'image',
        name: 'unrelated.png',
        isMissing: undefined,
      },
    ])

    markDeletedAssetsAsMissingMedia(
      makeGraph([node]),
      new Set(['sub/foo.png [output]']),
    )

    const store = useMissingMediaStore()
    expect(store.missingMediaCandidatesFor(ROOT_GRAPH_ID)).toEqual([
      {
        nodeId: '1',
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'sub/foo.png [output]',
        isMissing: true,
      },
    ])
  })

  it('does not cross-match basenames across input/output sources', () => {
    const inputNode = {
      id: 2,
      type: 'LoadImage',
      widgets: [{ name: 'image', value: 'foo.png' }],
    }
    const outputNode = {
      id: 3,
      type: 'LoadImage',
      widgets: [{ name: 'image', value: 'foo.png [output]' }],
    }

    markDeletedAssetsAsMissingMedia(
      makeGraph([inputNode, outputNode]),
      new Set(['foo.png']),
    )

    expect(mockScanNodeMediaCandidates).toHaveBeenCalledTimes(1)
    expect(mockScanNodeMediaCandidates).toHaveBeenCalledWith(
      expect.anything(),
      inputNode,
      { includeTemp: true },
    )
  })

  it('skips nodes with NEVER or BYPASS mode', () => {
    const bypassed = {
      id: 4,
      type: 'LoadImage',
      mode: 4,
      widgets: [{ name: 'image', value: 'foo.png [output]' }],
    }
    const never = {
      id: 5,
      type: 'LoadImage',
      mode: 2,
      widgets: [{ name: 'image', value: 'foo.png [output]' }],
    }

    markDeletedAssetsAsMissingMedia(
      makeGraph([bypassed, never]),
      new Set(['foo.png [output]']),
    )

    expect(mockScanNodeMediaCandidates).not.toHaveBeenCalled()
    const store = useMissingMediaStore()
    expect(store.missingMediaCandidatesFor(ROOT_GRAPH_ID)).toBeNull()
  })

  it('walks subgraph interiors and marks nested nodes', () => {
    const inner = {
      id: 100,
      type: 'LoadImage',
      widgets: [{ name: 'image', value: 'nested.png [output]' }],
    }
    const wrapper = {
      id: 50,
      widgets: [],
      isSubgraphNode: () => true,
      subgraph: { nodes: [inner] },
    }
    mockScanNodeMediaCandidates.mockReturnValue([
      {
        nodeId: '50:100',
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'nested.png [output]',
        isMissing: undefined,
      },
    ])

    markDeletedAssetsAsMissingMedia(
      makeGraph([wrapper]),
      new Set(['nested.png [output]']),
    )

    const store = useMissingMediaStore()
    expect(store.missingMediaCandidatesFor(ROOT_GRAPH_ID)).toEqual([
      {
        nodeId: '50:100',
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'nested.png [output]',
        isMissing: true,
      },
    ])
  })

  it.for([
    'deleted-host-only.png',
    'deleted-host-only.png [temp]',
    'deleted-host-only.png[temp]',
  ])(
    'marks a deleted asset referenced only by a promoted host widget: %s',
    (deletedValue) => {
      const { rootGraph } = createPromotedMediaRuntime({
        sourceIds: [100],
        hostIds: [50],
        hostValue: deletedValue,
        sourceValue: 'stale-interior.png',
        sourceOptions: [],
      })
      mockScanNodeMediaCandidates.mockRestore()

      markDeletedAssetsAsMissingMedia(rootGraph, new Set([deletedValue]))

      expect(
        useMissingMediaStore().missingMediaCandidatesFor(
          toRootGraphId(rootGraph.id),
        ),
      ).toEqual([
        {
          nodeId: '50',
          nodeType: 'LoadImage',
          widgetName: 'outer_image',
          promotedSources: [
            {
              executionId: '50:100',
              widgetName: 'image',
            },
          ],
          mediaType: 'image',
          name: deletedValue,
          isMissing: true,
        },
      ])
    },
  )

  it('is a no-op when no nodes reference any deleted value', () => {
    const node = {
      id: 2,
      type: 'LoadImage',
      widgets: [{ name: 'image', value: 'kept.png' }],
    }

    markDeletedAssetsAsMissingMedia(makeGraph([node]), new Set(['gone.png']))

    expect(mockScanNodeMediaCandidates).not.toHaveBeenCalled()
    const store = useMissingMediaStore()
    expect(store.missingMediaCandidatesFor(ROOT_GRAPH_ID)).toBeNull()
  })

  it('does nothing when the deleted value set is empty', () => {
    markDeletedAssetsAsMissingMedia(makeGraph([]), new Set())
    const store = useMissingMediaStore()
    expect(store.missingMediaCandidatesFor(ROOT_GRAPH_ID)).toBeNull()
  })
})
