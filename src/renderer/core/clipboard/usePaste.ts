import { zClipboardItems } from '@comfyorg/graph-model/workflowSchema'
import { useEventListener } from '@vueuse/core'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import {
  isCurrentCanvasCopy,
  pasteFromCanvasClipboard,
} from '@/core/graph/clipboard/canvasClipboard'
import { insertItems } from '@/core/graph/clipboard/graphTransfer'
import { dropLegacyClipboardNulls } from '@/core/graph/clipboard/legacyClipboardNulls'
import { t } from '@/i18n'
import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { isProjectSwitching } from '@/platform/workspace/projects/projectSwitchState'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { ComfyApp } from '@/types/comfy'
import {
  getFilesFromItems,
  hasAudioType,
  hasImageType,
  hasVideoType,
  isSyntheticImageBmpPlaceholder,
} from '@/utils/eventUtils'
import {
  isAudioNode,
  isImageNode,
  isSelectOnly,
  isVideoNode,
} from '@/utils/litegraphUtil'

import { parseClipboardHtml } from './clipboardHtml'
import { shouldIgnoreCopyPaste } from './clipboardTarget'
import {
  pasteAudioNode,
  pasteImageNode,
  pasteVideoNode,
} from './mediaClipboard'

export function cloneDataTransfer(original: DataTransfer): DataTransfer {
  const persistent = new DataTransfer()

  for (const type of original.types) {
    const data = original.getData(type)
    if (data) {
      persistent.setData(type, data)
    }
  }

  for (const item of original.items) {
    if (item.kind === 'file') {
      const file = item.getAsFile()
      if (file) {
        persistent.items.add(file)
      }
    }
  }

  persistent.dropEffect = original.dropEffect
  persistent.effectAllowed = original.effectAllowed

  return persistent
}

function pasteClipboardItems(data: DataTransfer): boolean {
  const parsed = parseClipboardHtml(data.getData('text/html'))
  if (parsed.status === 'absent') return false
  if (parsed.status === 'unreadable') {
    useErrorHandling().toastErrorHandler(parsed.cause)
    return true
  }

  const clipboardItems = zClipboardItems.safeParse(
    dropLegacyClipboardNulls(parsed.payload),
  )
  if (!clipboardItems.success) {
    useErrorHandling().toastErrorHandler(clipboardItems.error)
    return true
  }

  try {
    insertItems(useCanvasStore().getCanvas(), clipboardItems.data, {})
  } catch (err) {
    useErrorHandling().toastErrorHandler(err)
  }
  return true
}

function holdsLatestCanvasCopy(html: string): boolean {
  const parsed = parseClipboardHtml(html)
  return parsed.status === 'read' && isCurrentCanvasCopy(parsed.text)
}

function isWorkflow(
  value: unknown,
): value is Parameters<ComfyApp['loadGraphData']>[0] {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    (typeof value.version === 'number' || typeof value.version === 'string') &&
    'nodes' in value &&
    Array.isArray(value.nodes) &&
    'extra' in value &&
    typeof value.extra === 'object' &&
    value.extra !== null &&
    !Array.isArray(value.extra)
  )
}

type MediaFiles = {
  image: File[]
  video: File[]
  audio: File[]
}

function pasteIntoSelectedMediaNode(
  canvas: LGraphCanvas,
  items: DataTransferItemList,
  selectedNode: LGraphNode | undefined,
  media: MediaFiles,
): Promise<LGraphNode | null> | undefined {
  if (isImageNode(selectedNode) && media.image.length > 0) {
    return pasteImageNode(canvas, items, selectedNode, undefined, media.image)
  }
  if (isVideoNode(selectedNode) && media.video.length > 0) {
    return pasteVideoNode(canvas, items, selectedNode, undefined, media.video)
  }
  if (isAudioNode(selectedNode) && media.audio.length > 0) {
    return pasteAudioNode(canvas, items, selectedNode, undefined, media.audio)
  }
}

function pasteAsNewMediaNode(
  canvas: LGraphCanvas,
  items: DataTransferItemList,
  files: File[],
  media: MediaFiles,
): Promise<LGraphNode | null> | undefined {
  const first = files.find(
    (file) => hasImageType(file) || hasVideoType(file) || hasAudioType(file),
  )
  if (!first) return undefined
  if (hasImageType(first)) {
    return pasteImageNode(canvas, items, null, undefined, media.image)
  }
  if (hasVideoType(first)) {
    return pasteVideoNode(canvas, items, null, undefined, media.video)
  }
  return pasteAudioNode(canvas, items, null, undefined, media.audio)
}

function pasteMediaFile(
  canvas: LGraphCanvas,
  items: DataTransferItemList,
  selectedNode: LGraphNode | undefined,
  files: File[],
): Promise<LGraphNode | null> | undefined {
  const media: MediaFiles = {
    image: files.filter(hasImageType),
    video: files.filter(hasVideoType),
    audio: files.filter(hasAudioType),
  }
  return (
    pasteIntoSelectedMediaNode(canvas, items, selectedNode, media) ??
    pasteAsNewMediaNode(canvas, items, files, media)
  )
}

function isMediaNode(node: LGraphNode | undefined): boolean {
  return isImageNode(node) || isVideoNode(node) || isAudioNode(node)
}

function shouldSkipPaste(e: ClipboardEvent, shiftDown: boolean): boolean {
  return (
    e.defaultPrevented ||
    isProjectSwitching() ||
    shouldIgnoreCopyPaste(e.target) ||
    shiftDown
  )
}

async function pasteText(
  canvas: LGraphCanvas,
  data: string,
  isMediaNodeSelected: boolean,
  target: EventTarget | null,
): Promise<void> {
  let workflow: unknown
  try {
    data = data.slice(data.indexOf('{'))
    workflow = JSON.parse(data)
  } catch {
    try {
      data = data.slice(data.indexOf('workflow\n'))
      data = data.slice(data.indexOf('{'))
      workflow = JSON.parse(data)
    } catch {
      workflow = null
    }
  }

  if (isWorkflow(workflow)) {
    await useApp().loadGraphData(workflow, true, true, null, {
      initiator: 'user',
    })
  } else {
    if (
      (target instanceof HTMLTextAreaElement && target.type === 'textarea') ||
      (target instanceof HTMLInputElement && target.type === 'text')
    ) {
      return
    }

    if (!isMediaNodeSelected) {
      pasteFromCanvasClipboard(canvas)
    } else {
      useToast().info(t('toastMessages.nothingToPasteIntoNode'), {
        duration: 3000,
      })
    }
  }
}

export const usePaste = () => {
  const workspaceStore = useWorkspaceStore()
  const canvasStore = useCanvasStore()

  useEventListener(document, 'paste', async (e) => {
    if (shouldSkipPaste(e, workspaceStore.shiftDown)) return

    const { canvas } = canvasStore
    if (!canvas || isSelectOnly(canvas)) return

    if (!e.clipboardData) {
      console.error('No clipboard data on clipboard event')
      return
    }
    const files = getFilesFromItems(e.clipboardData.items).filter(
      (file) => !isSyntheticImageBmpPlaceholder(file),
    )
    const data = cloneDataTransfer(e.clipboardData)
    const selectedNode =
      canvas.selectedItems.size === 1 && canvas.current_node?.is_selected
        ? canvas.current_node
        : undefined
    const mediaPaste = pasteMediaFile(canvas, data.items, selectedNode, files)
    if (mediaPaste) {
      await mediaPaste
      return
    }

    const isMediaNodeSelected = isMediaNode(selectedNode)
    const html = data.getData('text/html')
    if (
      (!isMediaNodeSelected || holdsLatestCanvasCopy(html)) &&
      pasteClipboardItems(data)
    )
      return

    await pasteText(
      canvas,
      data.getData('text/plain'),
      isMediaNodeSelected,
      e.target,
    )
  })
}
