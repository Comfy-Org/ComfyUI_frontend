import { useChainCallback } from '@/composables/functional/useChainCallback'
import { partition } from 'es-toolkit'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { DraggedAssetInfo } from '@/platform/assets/integration/assetDrop'
import { parseAssetInfo } from '@/platform/assets/integration/assetDrop'
import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { MediaKind } from '@comfyorg/assets-core/media'
import { withHdrImageType } from '@/utils/eventUtils'
import { getMediaTypeFromFilename, getPathDetails } from '@/utils/formatUtil'
import { parseUrl } from '@/utils/urlSafety'

const UNSAFE_FILENAME_CHARACTERS = /[\\:*?"<>|]/

function getLowercaseSuffix(filename: string): string | undefined {
  return getPathDetails(filename).suffix?.toLowerCase()
}

function getFetchedAssetFileName({
  filename,
  display_name,
}: ResultItem): string | undefined {
  if (!filename || !display_name) return filename
  const label = getPathDetails(display_name).fullFilename
  const labelSuffix = getLowercaseSuffix(label)
  return labelSuffix &&
    (labelSuffix === getLowercaseSuffix(filename) ||
      /^blake3:[0-9a-f]{64}$/.test(filename)) &&
    !UNSAFE_FILENAME_CHARACTERS.test(label)
    ? label
    : filename
}

/**
 * What a drop filter can read from any dropped file: a `File`, or a stored
 * output dragged in by reference. `type` is the MIME type, as on `File`, and
 * is empty for a stored output, which carries its media kind instead.
 */
export type DroppedFileInfo = Pick<File, 'name' | 'type'> & {
  kind?: MediaKind
}

export function describeDroppedOutput(item: DraggedAssetInfo): DroppedFileInfo {
  const name = getFetchedAssetFileName(item) ?? ''
  return {
    name,
    type: '',
    kind: item.media_kind ?? getMediaTypeFromFilename(name),
  }
}

type DragHandler = (e: DragEvent) => boolean
type DropHandler<T> = (files: File[]) => Promise<T[]>

interface DragAndDropOptions<T> {
  onDragOver?: DragHandler
  onDrop: DropHandler<T>
  onResultItemDrop?: (
    item: DraggedAssetInfo,
    uploadFromUri: () => Promise<boolean>,
  ) => void | Promise<void>
  fileFilter?: (file: DroppedFileInfo) => boolean
  onReject?: (files: File[]) => boolean
}

/**
 * Adds drag and drop file handling to a node
 * Will also resolve 'text/uri-list' to a file before passing
 */
export const useNodeDragAndDrop = <T>(
  node: LGraphNode,
  options: DragAndDropOptions<T>,
) => {
  const { onDragOver, onDrop, fileFilter = () => true } = options

  const hasFiles = (items: DataTransferItemList) =>
    !!Array.from(items).find((f) => f.kind === 'file')

  const filterFiles = (files: FileList | File[]) =>
    Array.from(files).filter(fileFilter)

  function handleRejectedFiles(files: File[]) {
    return files.length > 0 && (options.onReject?.(files) ?? false)
  }

  const isDraggingFiles = (e: DragEvent | undefined) => {
    if (!e?.dataTransfer?.items) return false
    return (
      onDragOver?.(e) ??
      (hasFiles(e.dataTransfer.items) ||
        e.dataTransfer.types.includes('text/uri-list'))
    )
  }

  const installedDragOver = isDraggingFiles
  node.onDragOver = installedDragOver

  const installedDragDrop = async function (e: DragEvent) {
    const { dataTransfer } = e
    if (!dataTransfer) return false

    const droppedFiles = Array.from(dataTransfer.files, withHdrImageType)
    const [files, rejectedFiles] = partition(droppedFiles, fileFilter)
    const rejectedFilesClaimed = handleRejectedFiles(rejectedFiles)
    if (files.length) {
      await onDrop(files)
      return true
    }
    if (dataTransfer.files.length) {
      return rejectedFilesClaimed
    }
    const asset = parseAssetInfo(dataTransfer)
    const uri = dataTransfer.getData('text/uri-list')
    if (asset?.filename && options.onResultItemDrop) {
      await options.onResultItemDrop(asset, () => handleUriDrop(uri, asset))
      return true
    }
    return handleUriDrop(uri, asset)
  }

  async function handleUriDrop(baseUri: string, asset?: ResultItem) {
    if (!baseUri) return false
    const uri = parseUrl(baseUri, location.href)
    if (!uri || uri.origin !== location.origin) return false

    try {
      const resp = await fetch(uri)
      const fileName =
        (asset && getFetchedAssetFileName(asset)) ??
        uri.searchParams.get('filename') ??
        baseUri.split('/').at(-1)
      if (!fileName || !resp.ok) return false

      const blob = await resp.blob()
      const file = new File([blob], fileName, { type: blob.type })
      const uriFiles = filterFiles([file])
      if (!uriFiles.length) {
        return handleRejectedFiles([file])
      }

      await onDrop(uriFiles)
    } catch {
      return false
    }
    return true
  }
  node.onDragDrop = installedDragDrop

  node.onRemoved = useChainCallback(node.onRemoved, () => {
    if (node.onDragOver === installedDragOver) node.onDragOver = undefined
    if (node.onDragDrop === installedDragDrop) node.onDragDrop = undefined
  })
}
