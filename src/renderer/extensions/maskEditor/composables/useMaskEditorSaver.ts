import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { writeImageWidgetValue } from '@/renderer/extensions/maskEditor/composables/imageWidgetAdapter'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useMaskEditorDataStore } from '@/renderer/extensions/maskEditor/stores/maskEditorDataStore'
import { useMaskEditorStore } from '@comfyorg/mask-editor/maskEditorStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import type {
  EditorOutputData,
  EditorOutputLayer,
  ImageRef
} from '@/renderer/extensions/maskEditor/stores/maskEditorDataStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { createImageOutput } from '@comfyorg/mask-editor/imageOutput'
import { imageLayerFilenamesByTimestamp } from './layerFilenames'
import { isResultItemType } from '@/utils/typeGuardUtil'
import { createAnnotatedPath } from '@/utils/createAnnotatedPath'

import { copyPngTextMetadata } from './pngTextMetadata'

const CLIPSPACE_SUBFOLDER = 'clipspace'

export function useMaskEditorSaver() {
  const dataStore = useMaskEditorDataStore()
  const editorStore = useMaskEditorStore()
  const nodeOutputStore = useNodeOutputStore()

  const save = async (signal?: AbortSignal): Promise<'saved' | 'cancelled'> => {
    if (signal?.aborted) return 'cancelled'
    const sourceNode = dataStore.sourceNode
    if (!sourceNode || !dataStore.inputData) {
      throw new Error('No source node or input data')
    }
    const sourceRef = { ...dataStore.inputData.sourceRef }
    try {
      const outputData = await prepareOutputData()
      if (signal?.aborted) return 'cancelled'
      await copySourceMetadata(sourceRef, outputData, signal)
      if (signal?.aborted) return 'cancelled'
      dataStore.outputData = outputData
      await updateNodePreview(sourceNode, outputData, signal)
      if (signal?.aborted) return 'cancelled'
      await uploadAllLayers(outputData, signal)
      if (signal?.aborted) return 'cancelled'
      updateNodeWithServerReferences(sourceNode, outputData)
      useApp().canvas.setDirty(true)
      return 'saved'
    } catch (error) {
      if (signal?.aborted) return 'cancelled'
      console.error('[MaskEditorSaver] Save failed:', error)
      throw error
    }
  }

  async function copySourceMetadata(
    ref: ImageRef,
    outputData: EditorOutputData,
    signal?: AbortSignal
  ): Promise<void> {
    const source = await readSourceImage(ref, signal)
    if (!source || signal?.aborted) return
    for (const layer of [
      outputData.maskedImage,
      outputData.paintedMaskedImage
    ]) {
      const image = copyPngTextMetadata(source, layer.blob)
      if (!image) {
        reportSourceImageFailure(new Error('Invalid mask editor source PNG'))
        return
      }
      layer.blob = image
    }
  }

  async function readSourceImage(
    ref: ImageRef,
    signal?: AbortSignal
  ): Promise<ArrayBuffer | null> {
    const params = new URLSearchParams({ filename: ref.filename })
    if (ref.type) params.set('type', ref.type)
    if (ref.subfolder) params.set('subfolder', ref.subfolder)
    try {
      const response = await api.fetchApi(`/view?${params}`, { signal })
      if (signal?.aborted) return null
      if (!response.ok)
        return reportSourceImageFailure(
          new Error(
            `Failed to read mask editor source image (${response.status})`
          )
        )
      return await response.arrayBuffer()
    } catch (cause) {
      if (signal?.aborted) return null
      return reportSourceImageFailure(cause)
    }
  }

  function reportSourceImageFailure(cause: unknown): null {
    reportError(cause, {
      errorType: 'error_loading_mask_editor_source_image',
      surface: 'graph'
    })
    return null
  }

  async function prepareOutputData(): Promise<EditorOutputData> {
    const maskCanvas = editorStore.maskCanvas
    const paintCanvas = editorStore.rgbCanvas
    const imgCanvas = editorStore.imgCanvas

    if (!maskCanvas || !paintCanvas || !imgCanvas) {
      throw new Error('Canvas not initialized')
    }

    const timestamp = Date.now()
    const filenames = imageLayerFilenamesByTimestamp(timestamp)

    const layers = await createImageOutput({
      imgCanvas,
      maskCanvas,
      paintCanvas
    })

    return {
      maskedImage: {
        ...layers.maskedImage,
        ref: createFileRef(filenames.maskedImage)
      },
      paintLayer: { ...layers.paintLayer, ref: createFileRef(filenames.paint) },
      paintedImage: {
        ...layers.paintedImage,
        ref: createFileRef(filenames.paintedImage)
      },
      paintedMaskedImage: {
        ...layers.paintedMaskedImage,
        ref: createFileRef(filenames.paintedMaskedImage)
      }
    }
  }

  async function uploadAllLayers(
    outputData: EditorOutputData,
    signal?: AbortSignal
  ): Promise<void> {
    const uploaded: { layer: EditorOutputLayer; ref: ImageRef }[] = []
    const layers = [
      outputData.maskedImage,
      outputData.paintLayer,
      outputData.paintedImage,
      outputData.paintedMaskedImage
    ]
    for (const layer of layers) {
      if (signal?.aborted) return
      const ref = await uploadLayer(layer, signal)
      if (signal?.aborted) return
      uploaded.push({ layer, ref })
    }
    for (const { layer, ref } of uploaded) layer.ref = ref
  }

  async function uploadLayer(
    layer: EditorOutputLayer,
    signal?: AbortSignal
  ): Promise<ImageRef> {
    const formData = new FormData()
    formData.append('image', layer.blob, layer.ref.filename)
    formData.append('type', 'input')
    formData.append('subfolder', CLIPSPACE_SUBFOLDER)

    const response = await api.fetchApi('/upload/image', {
      method: 'POST',
      body: formData,
      signal
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(
        `Failed to upload ${layer.ref.filename} (${response.status}${body ? `: ${body}` : ''})`
      )
    }

    let data: UploadImageResponse
    try {
      data = await response.json()
    } catch (error) {
      throw new Error(
        `Invalid upload response for ${layer.ref.filename}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { cause: error }
      )
    }

    if (!data.name) {
      throw new Error(
        `Upload response missing 'name' for ${layer.ref.filename}`
      )
    }

    return {
      filename: data.name,
      subfolder: data.subfolder || '',
      type: data.type || 'input'
    }
  }

  async function updateNodePreview(
    node: LGraphNode,
    outputData: EditorOutputData,
    signal?: AbortSignal
  ): Promise<void> {
    const canvas = outputData.paintedMaskedImage.canvas
    const dataUrl = canvas.toDataURL('image/png')

    const mainImg = await loadImageFromUrl(dataUrl)
    if (signal?.aborted) return
    node.imgs = [mainImg]

    useApp().canvas.setDirty(true)
  }

  function updateNodeWithServerReferences(
    node: LGraphNode,
    outputData: EditorOutputData
  ): void {
    if (!node.graph) return

    const mainRef = outputData.paintedMaskedImage.ref
    const savedImage = {
      filename: mainRef.filename,
      subfolder: mainRef.subfolder,
      type: isResultItemType(mainRef.type) ? mainRef.type : 'input'
    }

    writeImageWidgetValue(node, createAnnotatedPath(savedImage))

    node.imgs = undefined
    nodeOutputStore.replaceNodeOutputImages(node, [savedImage])
    node.graph.setDirtyCanvas(true)
  }

  function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'

      img.onload = () => resolve(img)
      img.onerror = (error) => {
        console.error('[MaskEditorSaver] Failed to load image:', url, error)
        reject(new Error(`Failed to load image: ${url}`))
      }

      img.src = url
    })
  }

  function createFileRef(filename: string): ImageRef {
    return {
      filename,
      subfolder: CLIPSPACE_SUBFOLDER,
      type: 'input'
    }
  }

  return {
    save
  }
}
