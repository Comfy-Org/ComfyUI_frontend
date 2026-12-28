import { createMockFileList } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import { SUPPORTED_EXTENSIONS } from '@comfyorg/viewport3d/load3d/constants'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useLoad3dDrag } from '@/extensions/core/load3d/composables/useLoad3dDrag'

vi.mock(import('@/i18n'))

function createMockDragEvent(
  type: string,
  options: { hasFiles?: boolean; files?: File[]; types?: string[] } = {},
): DragEvent {
  const files = options.files || []
  const types = options.types ?? (options.hasFiles ? ['Files'] : [])

  const dataTransfer: Partial<DataTransfer> = {
    types,
    files: createMockFileList(files),
    dropEffect: 'none',
  }

  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })

  return event as DragEvent
}

const ASSET_DRAG_TYPES = ['application/x-comfy-asset-info', 'text/uri-list']

describe('useLoad3dDrag', () => {
  let mockOnModelDrop: (file: File) => void | Promise<void>

  beforeEach(() => {
    mockOnModelDrop = vi.fn()
  })

  it('should initialize with default state', () => {
    const { isDragging, dragMessage } = useLoad3dDrag({
      onModelDrop: mockOnModelDrop,
    })

    expect(isDragging.value).toBe(false)
    expect(dragMessage.value).toBe('')
  })

  describe('handleDragOver', () => {
    it('should set isDragging to true when files are being dragged', () => {
      const { isDragging, handleDragOver } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      const event = createMockDragEvent('dragover', { hasFiles: true })

      handleDragOver(event)

      expect(isDragging.value).toBe(true)
      expect(event.dataTransfer!.dropEffect).toBe('copy')
    })

    it('should not set isDragging when disabled', () => {
      const disabled = ref(true)
      const { isDragging, handleDragOver } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
        disabled,
      })

      const event = createMockDragEvent('dragover', { hasFiles: true })

      handleDragOver(event)

      expect(isDragging.value).toBe(false)
    })

    it('should not set isDragging when no files are being dragged', () => {
      const { isDragging, handleDragOver } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      const event = createMockDragEvent('dragover', { hasFiles: false })

      handleDragOver(event)

      expect(isDragging.value).toBe(false)
    })
  })

  describe('handleDragLeave', () => {
    it('should reset isDragging to false', () => {
      const { isDragging, handleDragLeave, handleDragOver } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      // First set isDragging to true
      const dragOverEvent = createMockDragEvent('dragover', { hasFiles: true })
      handleDragOver(dragOverEvent)
      expect(isDragging.value).toBe(true)

      // Then test dragleave
      handleDragLeave()
      expect(isDragging.value).toBe(false)
    })
  })

  describe('handleDrop', () => {
    it('should call onModelDrop with valid model file', async () => {
      const { handleDrop } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      const modelFile = new File([], 'model.glb', { type: 'model/gltf-binary' })
      const event = createMockDragEvent('drop', {
        hasFiles: true,
        files: [modelFile],
      })

      await handleDrop(event)

      expect(mockOnModelDrop).toHaveBeenCalledWith(modelFile)
    })

    it('should show error toast for unsupported file types', async () => {
      const { handleDrop } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      const invalidFile = new File([], 'image.png', { type: 'image/png' })
      const event = createMockDragEvent('drop', {
        hasFiles: true,
        files: [invalidFile],
      })

      await handleDrop(event)

      expect(mockOnModelDrop).not.toHaveBeenCalled()
      expect(useToast().warning).toHaveBeenCalledWith(
        'load3d.unsupportedFileType',
      )
    })

    it('should not call onModelDrop when disabled', async () => {
      const disabled = ref(true)
      const { handleDrop } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
        disabled,
      })

      const modelFile = new File([], 'model.glb', { type: 'model/gltf-binary' })
      const event = createMockDragEvent('drop', {
        hasFiles: true,
        files: [modelFile],
      })

      await handleDrop(event)

      expect(mockOnModelDrop).not.toHaveBeenCalled()
    })

    it('should reset isDragging after drop', async () => {
      const { isDragging, handleDrop, handleDragOver } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      // Set isDragging to true
      const dragOverEvent = createMockDragEvent('dragover', { hasFiles: true })
      handleDragOver(dragOverEvent)
      expect(isDragging.value).toBe(true)

      // Drop the file
      const modelFile = new File([], 'model.glb', { type: 'model/gltf-binary' })
      const dropEvent = createMockDragEvent('drop', {
        hasFiles: true,
        files: [modelFile],
      })

      await handleDrop(dropEvent)

      expect(isDragging.value).toBe(false)
    })

    it('should support all valid 3D model extensions', async () => {
      const { handleDrop } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      const extensions = [...SUPPORTED_EXTENSIONS]

      for (const ext of extensions) {
        vi.mocked(mockOnModelDrop).mockClear()

        const modelFile = new File([], `model${ext}`)
        const event = createMockDragEvent('drop', {
          hasFiles: true,
          files: [modelFile],
        })

        await handleDrop(event)

        expect(mockOnModelDrop).toHaveBeenCalledWith(modelFile)
      }
    })

    it('should handle empty file list', async () => {
      const { handleDrop } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
      })

      const event = createMockDragEvent('drop', {
        hasFiles: true,
        files: [],
      })

      await handleDrop(event)

      expect(mockOnModelDrop).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
    })
  })

  describe('event ownership', () => {
    it.for([
      { name: 'dragover', handler: 'handleDragOver' },
      { name: 'drop', handler: 'handleDrop' },
    ] as const)(
      'leaves a $name without files to the node',
      async ({ name, handler }) => {
        const drag = useLoad3dDrag({ onModelDrop: mockOnModelDrop })
        const event = createMockDragEvent(name, { types: ASSET_DRAG_TYPES })

        await drag[handler](event)

        expect(event.defaultPrevented).toBe(false)
        expect(event.cancelBubble).toBe(false)
        expect(drag.isDragging.value).toBe(false)
        expect(mockOnModelDrop).not.toHaveBeenCalled()
      },
    )

    it.for([
      { name: 'dragover', handler: 'handleDragOver', disabled: false },
      { name: 'drop', handler: 'handleDrop', disabled: false },
      { name: 'dragover', handler: 'handleDragOver', disabled: true },
      { name: 'drop', handler: 'handleDrop', disabled: true },
    ] as const)(
      'claims a $name carrying files when disabled is $disabled',
      async ({ name, handler, disabled }) => {
        const drag = useLoad3dDrag({ onModelDrop: mockOnModelDrop, disabled })
        const event = createMockDragEvent(name, {
          hasFiles: true,
          files: [new File([], 'model.glb')],
        })

        await drag[handler](event)

        expect(event.defaultPrevented).toBe(true)
        expect(event.cancelBubble).toBe(true)
      },
    )

    it('claims an asset drag while disabled so it never reaches the canvas', async () => {
      const { handleDrop } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
        disabled: true,
      })
      const event = createMockDragEvent('drop', { types: ASSET_DRAG_TYPES })

      await handleDrop(event)

      expect(event.defaultPrevented).toBe(true)
    })
  })

  describe('disabled option', () => {
    it('should work with reactive disabled ref', () => {
      const disabled = ref(false)
      const { isDragging, handleDragOver } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
        disabled,
      })

      const event = createMockDragEvent('dragover', { hasFiles: true })

      // Should work when disabled is false
      handleDragOver(event)
      expect(isDragging.value).toBe(true)

      // Reset
      isDragging.value = false

      // Should not work when disabled is true
      disabled.value = true
      handleDragOver(event)
      expect(isDragging.value).toBe(false)
    })

    it('should work with plain boolean', () => {
      const { isDragging, handleDragOver } = useLoad3dDrag({
        onModelDrop: mockOnModelDrop,
        disabled: false,
      })

      const event = createMockDragEvent('dragover', { hasFiles: true })
      handleDragOver(event)
      expect(isDragging.value).toBe(true)
    })
  })
})
