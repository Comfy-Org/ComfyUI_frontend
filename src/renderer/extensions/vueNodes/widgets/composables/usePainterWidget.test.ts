import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { assert, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  getNodeWidgetValue,
  setNodeWidgetValue,
} from '@/core/graph/widgets/nodeWidgetValues'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { usePainterDraftStore } from '@/renderer/extensions/painter/painterDraftStore'
import { api } from '@/scripts/api'

import { usePainterWidget } from './usePainterWidget'

vi.mock(import('@/scripts/api'))

function painterNode(mask: string) {
  const graph = new LGraph()
  const node = new LGraphNode('Painter')
  const widget = usePainterWidget()(node, { type: 'PAINTER', name: 'mask' })
  graph.add(node)
  setNodeWidgetValue(node, 'mask', mask)
  const id: WidgetId = widgetId(graph.rootGraph.id, node.id, 'mask')
  const serialize = () => {
    assert.exists(widget.serializeValue)
    return widget.serializeValue(node, 0)
  }
  return { node, id, serialize }
}

function drawing(content: string): Promise<Blob | null> {
  return Promise.resolve(new Blob([content]))
}

function uploadedAs(name: string, subfolder = 'painter') {
  return Response.json({ name, subfolder, type: 'input' })
}

describe('usePainterWidget serialization', () => {
  it('sends the mask as is when nothing was drawn', async () => {
    const { serialize } = painterNode('painter/existing.png [input]')

    await expect(serialize()).resolves.toBe('painter/existing.png [input]')
    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it.for([
    {
      server: 'a server that keeps the painter subfolder',
      subfolder: 'painter',
      expected: 'painter/uploaded.png',
    },
    {
      server: 'a server that flattens subfolders',
      subfolder: '',
      expected: 'uploaded.png',
    },
  ])(
    'uploads an unsent drawing once to the painter subfolder on $server',
    async ({ subfolder, expected }) => {
      const { node, id, serialize } = painterNode('')
      usePainterDraftStore().saveDraft(id, '', drawing('stroke'))
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        uploadedAs('uploaded.png', subfolder),
      )

      await expect(serialize()).resolves.toBe(expected)
      await expect(serialize()).resolves.toBe(expected)

      expect(getNodeWidgetValue(node, 'mask')).toBe(expected)
      expect(api.fetchApi).toHaveBeenCalledOnce()
      const [path, init] = vi.mocked(api.fetchApi).mock.calls[0]
      expect(path).toBe('/upload/image')
      const body = init?.body
      assert.instanceOf(body, FormData)
      expect(body.get('type')).toBe('input')
      expect(body.get('subfolder')).toBe('painter')
      expect(body.get('image')).toBeInstanceOf(Blob)
    },
  )

  it('uploads the drawing the mounted painter captures when the run starts', async () => {
    const { id, serialize } = painterNode('')
    const drafts = usePainterDraftStore()
    drafts.saveDraft(id, '', drawing('finished stroke'))
    const live = new Blob(['stroke in progress'])
    drafts.watchLiveDrawing(id, () =>
      drafts.saveDraft(id, '', Promise.resolve(live)),
    )
    vi.mocked(api.fetchApi).mockResolvedValueOnce(uploadedAs('uploaded.png'))

    await expect(serialize()).resolves.toBe('painter/uploaded.png')

    const body = vi.mocked(api.fetchApi).mock.calls[0][1]?.body
    assert.instanceOf(body, FormData)
    const uploaded = body.get('image')
    assert.instanceOf(uploaded, Blob)
    await expect(uploaded.text()).resolves.toBe('stroke in progress')
  })

  describe('a painter that was never drawn on', () => {
    function encodedCanvases() {
      const sizes: { width: number; height: number }[] = []
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
        function (this: HTMLCanvasElement, done) {
          sizes.push({ width: this.width, height: this.height })
          done(new Blob(['transparent'], { type: 'image/png' }))
        },
      )
      return sizes
    }

    it('uploads one transparent image of the node size and keeps its path', async () => {
      const { node, id, serialize } = painterNode('')
      node.addWidget('number', 'width', 300, null)
      node.addWidget('number', 'height', 200, null)
      const encoded = encodedCanvases()
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        uploadedAs('placeholder.png'),
      )

      await expect(serialize()).resolves.toBe('painter/placeholder.png')
      await expect(serialize()).resolves.toBe('painter/placeholder.png')

      expect(encoded).toEqual([{ width: 300, height: 200 }])
      expect(api.fetchApi).toHaveBeenCalledOnce()
      expect(getNodeWidgetValue(node, 'mask')).toBe('painter/placeholder.png')
      expect(usePainterDraftStore().getDraft(id)).toEqual({
        mask: 'painter/placeholder.png',
      })
    })

    it('uploads a 512 square image when the node has no size widgets', async () => {
      const { serialize } = painterNode('')
      const encoded = encodedCanvases()
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        uploadedAs('placeholder.png'),
      )

      await serialize()

      expect(encoded).toEqual([{ width: 512, height: 512 }])
    })
  })

  it('leaves a canvas cleared during the upload of its first drawing cleared', async () => {
    const { node, id, serialize } = painterNode('')
    const drafts = usePainterDraftStore()
    drafts.saveDraft(id, '', drawing('stroke'))
    let finishUpload!: (response: Response) => void
    vi.mocked(api.fetchApi).mockReturnValueOnce(
      new Promise((resolve) => {
        finishUpload = resolve
      }),
    )

    const run = serialize()
    await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledOnce())
    drafts.discardDraft(id)
    finishUpload(uploadedAs('uploaded.png'))
    await expect(run).resolves.toBe('painter/uploaded.png')

    expect(getNodeWidgetValue(node, 'mask')).toBe('')
    expect(drafts.getDraft(id)).toBeUndefined()
  })

  it('ignores a drawing made on top of a mask the widget no longer holds', async () => {
    const { id, serialize } = painterNode('painter/replaced.png [input]')
    usePainterDraftStore().saveDraft(
      id,
      'painter/original.png [input]',
      drawing('stroke'),
    )

    await expect(serialize()).resolves.toBe('painter/replaced.png [input]')
    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it('keeps a drawing made during the upload for the next run', async () => {
    const { id, serialize } = painterNode('')
    const drafts = usePainterDraftStore()
    drafts.saveDraft(id, '', drawing('first stroke'))
    let finishUpload!: (response: Response) => void
    vi.mocked(api.fetchApi).mockReturnValueOnce(
      new Promise((resolve) => {
        finishUpload = resolve
      }),
    )

    const firstRun = serialize()
    await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledOnce())
    const newer = drawing('second stroke')
    drafts.saveDraft(id, '', newer)
    finishUpload(uploadedAs('first.png'))
    await expect(firstRun).resolves.toBe('painter/first.png')

    expect(drafts.getDraft(id)).toEqual({
      mask: 'painter/first.png',
      image: newer,
    })
    vi.mocked(api.fetchApi).mockResolvedValueOnce(uploadedAs('second.png'))
    await expect(serialize()).resolves.toBe('painter/second.png')
  })

  it('leaves a mask changed during the upload alone', async () => {
    const { node, id, serialize } = painterNode('')
    const drafts = usePainterDraftStore()
    const stroke = drawing('stroke')
    drafts.saveDraft(id, '', stroke)
    let finishUpload!: (response: Response) => void
    vi.mocked(api.fetchApi).mockReturnValueOnce(
      new Promise((resolve) => {
        finishUpload = resolve
      }),
    )

    const run = serialize()
    await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledOnce())
    setNodeWidgetValue(node, 'mask', 'painter/undone.png [input]')
    finishUpload(uploadedAs('uploaded.png'))
    await expect(run).resolves.toBe('painter/uploaded.png')

    expect(getNodeWidgetValue(node, 'mask')).toBe('painter/undone.png [input]')
    expect(drafts.getDraft(id)).toEqual({ mask: '', image: stroke })
  })

  it('sends the mask as is when the drawing could not be encoded', async () => {
    const { id, serialize } = painterNode('')
    usePainterDraftStore().saveDraft(id, '', Promise.resolve(null))

    await expect(serialize()).resolves.toBe('')
    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it.for([
    {
      failure: 'the response has no file name',
      response: () => Response.json({}),
      error: /missing 'name'/,
      toast: 'Painter image upload returned no file name',
    },
    {
      failure: 'the response body is not JSON',
      response: () => new Response('not json', { status: 200 }),
      error: /Failed to upload painter image: 200/,
      toast: expect.stringMatching(/^Failed to upload painter image: 200/),
    },
    {
      failure: 'the server rejects the upload',
      response: () =>
        new Response('disk full', { status: 500, statusText: 'Error' }),
      error: /Failed to upload painter image: 500 - disk full/,
      toast: 'Failed to upload painter image: 500 - disk full',
    },
  ])(
    'fails the run with a warning when $failure',
    async ({ response, error, toast }) => {
      const { id, serialize } = painterNode('')
      usePainterDraftStore().saveDraft(id, '', drawing('stroke'))
      vi.mocked(api.fetchApi).mockResolvedValueOnce(response())

      await expect(serialize()).rejects.toThrow(error)
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ kind: 'warning', title: toast }),
      ])
    },
  )

  it('fails the run with a warning when the upload request cannot be sent', async () => {
    const { id, serialize } = painterNode('')
    usePainterDraftStore().saveDraft(id, '', drawing('stroke'))
    vi.mocked(api.fetchApi).mockRejectedValueOnce(new TypeError('offline'))

    await expect(serialize()).rejects.toThrow(
      'Failed to upload painter image: 0 - offline',
    )
  })
})
