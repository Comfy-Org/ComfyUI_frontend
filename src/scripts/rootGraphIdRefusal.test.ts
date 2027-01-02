import { zeroUuid } from '@comfyorg/graph-model/uuid'
import { describe, expect, it, vi } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'

import { recordRootGraphIdRefusal } from './rootGraphIdRefusal'

const mocks = vi.hoisted(() => ({ addBreadcrumb: vi.fn() }))

vi.mock(import('@sentry/vue'), () => ({
  addBreadcrumb: mocks.addBreadcrumb,
}))

const savedId = '033d3bff-571b-4602-b3ad-b4c417f5fca8'

function rootWithId(id: string): LGraph {
  const graph = new LGraph()
  graph.id = id
  graph.revision = 1
  return graph
}

describe('recordRootGraphIdRefusal', () => {
  it('records nothing when the load kept the saved id', () => {
    const graph = rootWithId(savedId)

    const holder = recordRootGraphIdRefusal({
      requestedId: savedId,
      graph,
      workflowGraphs: [graph],
      canvasRoot: graph,
      reload: false,
    })

    expect(holder).toBeUndefined()
    expect(mocks.addBreadcrumb).not.toHaveBeenCalled()
  })

  it('names another open workflow as the holder', () => {
    const open = rootWithId(savedId)
    const loaded = new LGraph()

    const holder = recordRootGraphIdRefusal({
      requestedId: savedId,
      graph: loaded,
      workflowGraphs: [open, loaded],
      canvasRoot: open,
      reload: false,
    })

    expect(holder).toBe('other_workflow')
    expect(mocks.addBreadcrumb).toHaveBeenCalledWith({
      category: 'graph',
      level: 'warning',
      message: `Root graph kept id ${loaded.id}: ${savedId} is held (other_workflow)`,
      data: {
        holder: 'other_workflow',
        heldInMetadata: true,
        heldInEntityIds: true,
        reload: false,
      },
    })
  })

  it('names a live graph no workflow owns as the holder', () => {
    const leaked = rootWithId(savedId)
    const loaded = new LGraph()

    const holder = recordRootGraphIdRefusal({
      requestedId: savedId,
      graph: loaded,
      workflowGraphs: [loaded],
      canvasRoot: leaked,
      reload: true,
    })

    expect(holder).toBe('canvas_root')
    expect(mocks.addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ holder: 'canvas_root', reload: true }),
      }),
    )
  })

  it('reports an unowned holder when neither a workflow nor the canvas holds it', () => {
    rootWithId(savedId)
    const loaded = new LGraph()

    const holder = recordRootGraphIdRefusal({
      requestedId: savedId,
      graph: loaded,
      workflowGraphs: [loaded],
      canvasRoot: loaded,
      reload: false,
    })

    expect(holder).toBe('unowned')
    expect(mocks.addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ holder: 'unowned' }),
      }),
    )
  })

  it.for([
    { name: 'an empty id', requestedId: '' },
    { name: 'the zero id', requestedId: zeroUuid },
  ])('ignores a payload with $name', ({ requestedId }) => {
    const holder = recordRootGraphIdRefusal({
      requestedId,
      graph: new LGraph(),
      workflowGraphs: [],
      canvasRoot: undefined,
      reload: false,
    })

    expect(holder).toBeUndefined()
    expect(mocks.addBreadcrumb).not.toHaveBeenCalled()
  })

  it('ignores a payload with no saved id', () => {
    const holder = recordRootGraphIdRefusal({
      requestedId: undefined,
      graph: new LGraph(),
      workflowGraphs: [],
      canvasRoot: undefined,
      reload: false,
    })

    expect(holder).toBeUndefined()
    expect(mocks.addBreadcrumb).not.toHaveBeenCalled()
  })
})
