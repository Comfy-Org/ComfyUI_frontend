import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import { assert, describe, expect, it, vi } from 'vitest'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { createMockChangeTracker } from '@/utils/__tests__/workflowTestUtils'

import { usePainterDraftStore } from './painterDraftStore'

vi.mock(import('@/scripts/api'))

const graph = '4b2f1a9e-7c3d-4e5f-8a6b-1c2d3e4f5a6b'
const mask = widgetId(graph, toNodeId(1), 'mask')

function drawing(content: string): Promise<Blob | null> {
  return Promise.resolve(new Blob([content]))
}

describe('painterDraftStore', () => {
  it('keeps a saved drawing until it is discarded', () => {
    const store = usePainterDraftStore()
    const image = drawing('stroke')

    store.saveDraft(mask, 'painter/base.png [input]', image)
    expect(store.getDraft(mask)).toEqual({
      mask: 'painter/base.png [input]',
      image,
    })

    store.discardDraft(mask)
    expect(store.getDraft(mask)).toBeUndefined()
  })

  it.for([
    {
      reset: 'clearGraph',
      clear: () => useWidgetValueStore().clearGraph(graph),
    },
    {
      reset: 'clearNode',
      clear: () => useWidgetValueStore().clearNode(graph, toNodeId(1)),
    },
  ])(
    'keeps the drawing when the widget values are reset by $reset',
    ({ clear }) => {
      const store = usePainterDraftStore()
      const image = drawing('stroke')
      store.saveDraft(mask, '', image)

      clear()

      expect(store.getDraft(mask)).toEqual({ mask: '', image })
    },
  )

  it('forgets the drawings of a closed workflow and keeps the others', async () => {
    const store = usePainterDraftStore()
    const otherGraph = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a'
    const otherMask = widgetId(otherGraph, toNodeId(1), 'mask')
    const otherImage = drawing('other stroke')
    store.saveDraft(mask, '', drawing('stroke'))
    store.saveDraft(otherMask, '', otherImage)
    const workflows = useWorkflowStore()
    const workflow = workflows.createTemporary('painter.json')
    workflow.changeTracker = createMockChangeTracker({
      activeState: {
        id: graph,
        last_node_id: 0,
        last_link_id: 0,
        nodes: [],
        links: [],
        groups: [],
        config: {},
        version: 0.4,
      },
    })

    await workflows.closeWorkflow(workflow)

    expect(store.getDraft(mask)).toBeUndefined()
    expect(store.getDraft(otherMask)).toEqual({ mask: '', image: otherImage })
  })

  it('marks the uploaded drawing as matching the uploaded file', () => {
    const store = usePainterDraftStore()
    store.saveDraft(mask, '', drawing('stroke'))
    const uploaded = store.getDraft(mask)
    assert.exists(uploaded)

    store.markUploaded(mask, uploaded, 'painter/uploaded.png')

    expect(store.getDraft(mask)).toEqual({ mask: 'painter/uploaded.png' })
  })

  it('keeps a drawing made during the upload unsent, on top of the uploaded file', () => {
    const store = usePainterDraftStore()
    store.saveDraft(mask, '', drawing('first stroke'))
    const uploaded = store.getDraft(mask)
    assert.exists(uploaded)
    const newer = drawing('second stroke')
    store.saveDraft(mask, '', newer)

    store.markUploaded(mask, uploaded, 'painter/uploaded.png')

    expect(store.getDraft(mask)).toEqual({
      mask: 'painter/uploaded.png',
      image: newer,
    })
  })

  it('asks the watching painter to capture its live drawing', () => {
    const store = usePainterDraftStore()
    const capture = vi.fn()
    store.watchLiveDrawing(mask, capture)

    store.captureLiveDrawing(mask)

    expect(capture).toHaveBeenCalledOnce()
  })

  it('stops asking a painter that released its live drawing', () => {
    const store = usePainterDraftStore()
    const capture = vi.fn()
    const release = store.watchLiveDrawing(mask, capture)

    release()
    store.captureLiveDrawing(mask)

    expect(capture).not.toHaveBeenCalled()
  })

  it('keeps asking the newer painter when an older one of the same widget releases', () => {
    const store = usePainterDraftStore()
    const older = vi.fn()
    const newer = vi.fn()
    const releaseOlder = store.watchLiveDrawing(mask, older)
    store.watchLiveDrawing(mask, newer)

    releaseOlder()
    store.captureLiveDrawing(mask)

    expect(older).not.toHaveBeenCalled()
    expect(newer).toHaveBeenCalledOnce()
  })

  it('keeps asking the first painter when a later one of the same widget releases', () => {
    const store = usePainterDraftStore()
    const first = vi.fn()
    const later = vi.fn()
    store.watchLiveDrawing(mask, first)
    const releaseLater = store.watchLiveDrawing(mask, later)

    releaseLater()
    store.captureLiveDrawing(mask)

    expect(first).toHaveBeenCalledOnce()
    expect(later).not.toHaveBeenCalled()
  })

  it('asks every mounted painter of the same widget', () => {
    const store = usePainterDraftStore()
    const first = vi.fn()
    const second = vi.fn()
    store.watchLiveDrawing(mask, first)
    store.watchLiveDrawing(mask, second)

    store.captureLiveDrawing(mask)

    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()
  })

  it('keeps a drawing discarded during the upload discarded', () => {
    const store = usePainterDraftStore()
    store.saveDraft(mask, '', drawing('stroke'))
    const uploaded = store.getDraft(mask)
    assert.exists(uploaded)
    store.discardDraft(mask)

    store.markUploaded(mask, uploaded, 'painter/uploaded.png')

    expect(store.getDraft(mask)).toBeUndefined()
  })
})
