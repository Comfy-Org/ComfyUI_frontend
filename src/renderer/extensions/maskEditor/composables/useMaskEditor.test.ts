import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useDialogStore } from '@/stores/dialogStore'

let mockDialogStore: ReturnType<typeof useDialogStore>

vi.mock<unknown>(
  import('@/renderer/extensions/maskEditor/components/dialog/TopBarHeader.vue'),
  () => ({
    default: { name: 'TopBarHeaderStub' },
  }),
)

vi.mock<unknown>(
  import('@/renderer/extensions/maskEditor/components/MaskEditorContent.vue'),
  () => ({
    default: { name: 'MaskEditorContentStub' },
  }),
)

import { useMaskEditor } from '@/renderer/extensions/maskEditor/composables/useMaskEditor'

type NodeShape = Partial<Pick<LGraphNode, 'imgs' | 'previewMediaType'>>

function nodeWithImage(overrides: NodeShape = {}): LGraphNode {
  const node = new LGraphNode('Test')
  node.imgs = overrides.imgs ?? [new Image()]
  node.previewMediaType = overrides.previewMediaType
  return node
}

describe('useMaskEditor', () => {
  beforeEach(() => {
    mockDialogStore = useDialogStore()
  })

  describe('openMaskEditor', () => {
    it('should open the dialog with the node forwarded as a prop', () => {
      const node = nodeWithImage()

      useMaskEditor().openMaskEditor(node)

      expect(mockDialogStore.showDialog).toHaveBeenCalledTimes(1)
      expect(mockDialogStore.showDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'global-mask-editor',
          props: { node },
        }),
      )
    })

    it('should pass header and content components to the dialog', () => {
      useMaskEditor().openMaskEditor(nodeWithImage())

      expect(mockDialogStore.showDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          headerComponent: expect.anything(),
          component: expect.anything(),
        }),
      )
    })

    it('should configure modal dialog with maximizable and closable flags', () => {
      useMaskEditor().openMaskEditor(nodeWithImage())

      expect(mockDialogStore.showDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          dialogComponentProps: expect.objectContaining({
            maximizable: true,
            closable: true,
            dismissOnPointerDownOutside: false,
          }),
        }),
      )
    })

    it('should accept a node whose previewMediaType is "image" without imgs', () => {
      const node = nodeWithImage({
        imgs: undefined,
        previewMediaType: 'image',
      })

      useMaskEditor().openMaskEditor(node)

      expect(mockDialogStore.showDialog).toHaveBeenCalledTimes(1)
    })

    it('should log and bail when node is null', () => {
      useMaskEditor().openMaskEditor(null)

      expect(console.error).toHaveBeenCalledWith(
        '[MaskEditor] No node provided',
      )
      expect(mockDialogStore.showDialog).not.toHaveBeenCalled()
    })

    it('should log and bail when node has neither imgs nor image preview', () => {
      const node = nodeWithImage({ imgs: [], previewMediaType: undefined })

      useMaskEditor().openMaskEditor(node)

      expect(console.error).toHaveBeenCalledWith(
        '[MaskEditor] Node has no images',
      )
      expect(mockDialogStore.showDialog).not.toHaveBeenCalled()
    })

    it('should bail when node has empty imgs and a non-image preview type', () => {
      const node = nodeWithImage({ imgs: [], previewMediaType: 'video' })

      useMaskEditor().openMaskEditor(node)

      expect(mockDialogStore.showDialog).not.toHaveBeenCalled()
    })
  })
})
