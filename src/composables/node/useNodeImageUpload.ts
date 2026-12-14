import { useNodeDragAndDrop } from '@/composables/node/useNodeDragAndDrop'
import { useNodeFileInput } from '@/composables/node/useNodeFileInput'
import { useNodePaste } from '@/composables/node/useNodePaste'
import { t } from '@/i18n'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useToast } from '@/components/ui/toast/toastStore'
import type { DraggedAssetInfo } from '@/platform/assets/integration/assetDrop'
import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { api } from '@/scripts/api'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { uploadTimeoutMs } from '@/utils/uploadTimeout'
import { isCloud } from '@/platform/distribution/types'
import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'

const BYTES_PER_MB = 1024 * 1024

function buildUploadErrorMessage(resp: Response) {
  if (resp.status === 413) {
    const maxUploadSize = api.getServerFeature<number>(
      ServerFeatureFlag.MAX_UPLOAD_SIZE
    )
    return typeof maxUploadSize === 'number' && maxUploadSize > 0
      ? t('g.uploadFileTooLargeWithLimit', {
          limit: Math.round(maxUploadSize / BYTES_PER_MB)
        })
      : t('g.uploadFileTooLarge')
  }

  return t('g.uploadFailed', {
    reason: resp.statusText || `HTTP ${resp.status}`
  })
}

interface ImageUploadFormFields {
  /**
   * The folder to upload the file to.
   * @example 'input', 'output', 'temp'
   */
  type: ResultItemType
}

const uploadFile = async (
  file: File,
  timeoutMs: number,
  formFields: Partial<ImageUploadFormFields> = {}
) => {
  const body = new FormData()
  body.append('image', file)
  if (formFields.type) body.append('type', formFields.type)

  const resp = await api.fetchApi('/upload/image', {
    method: 'POST',
    body,
    timeoutMs
  })

  if (resp.status !== 200) {
    useToast().warning(buildUploadErrorMessage(resp))
    return
  }

  const data = await resp.json()

  // Update AssetsStore input assets when files are uploaded to input folder
  if (formFields.type === 'input' || !formFields.type) {
    await useAssetsStore().inputAssets.invalidate()
  }

  return data.subfolder ? `${data.subfolder}/${data.name}` : data.name
}

interface ImageUploadOptions {
  fileFilter?: (file: File) => boolean
  resultItemFilter?: (item: DraggedAssetInfo) => boolean
  onUploadComplete: (paths: (string | ResultItem)[]) => void
  allow_batch?: boolean
  /**
   * The file types to accept.
   * @example 'image/png,image/jpeg,image/webp,video/webm,video/mp4'
   */
  accept?: string
  /**
   * The folder to upload the file to.
   * @example 'input', 'output', 'temp'
   */
  folder?: ResultItemType
  onUploadStart?: (files: File[]) => void
  onUploadError?: () => void
  onReject?: (files: File[]) => boolean
}

/**
 * Adds image upload to a node via drag & drop, paste, and file input.
 */
export const useNodeImageUpload = (
  node: LGraphNode,
  options: ImageUploadOptions
) => {
  const {
    fileFilter,
    resultItemFilter = () => true,
    onUploadComplete,
    allow_batch,
    accept
  } = options

  const handleUpload = async (
    file: File,
    timeoutMs = uploadTimeoutMs([file])
  ) => {
    if (blockForSignUp()) return
    try {
      const path = await uploadFile(file, timeoutMs, {
        type: options.folder
      })
      if (!path) return
      return path
    } catch (error) {
      if (error instanceof DOMException && error.name === 'TimeoutError') {
        useToast().warning(t('g.uploadTimedOut'))
      } else {
        useToast().warning(
          t('g.uploadFailed', {
            reason: getErrorMessage(error) ?? t('g.unknownError')
          })
        )
      }
    }
  }

  const handleUploadBatch = async (files: File[]) => {
    if (blockForSignUp()) return []
    if (node.isUploading) {
      useToast().warning(t('g.uploadAlreadyInProgress'))
      return []
    }
    node.isUploading = true

    try {
      node.imgs = undefined
      node.graph?.setDirtyCanvas(true)
      options.onUploadStart?.(files)

      const timeoutMs = uploadTimeoutMs(files)
      const paths = await Promise.all(
        files.map((file) => handleUpload(file, timeoutMs))
      )
      const validPaths = paths.filter((p): p is string => !!p)
      if (validPaths.length) {
        onUploadComplete(validPaths)
      } else {
        options.onUploadError?.()
      }
      return validPaths
    } finally {
      node.isUploading = false
      node.graph?.setDirtyCanvas(true)
    }
  }

  useNodeDragAndDrop(node, {
    fileFilter,
    onReject: options.onReject,
    onDrop: handleUploadBatch,
    async onResultItemDrop(item, uploadFromUri) {
      if (!resultItemFilter(item)) {
        useToast().warning(t('mediaAsset.unsupportedFileType'))
        return
      }
      if (isCloud && item.type === 'temp' && item.filename) {
        const query = new URLSearchParams({
          filename: item.filename,
          subfolder: item.subfolder ?? '',
          type: item.type
        })
        const response = await api
          .fetchApi(`/view?${query}`)
          .catch(() => undefined)
        void response?.body?.cancel().catch(() => {})
        if (response?.status === 404 || response?.status === 410) {
          if (!(await uploadFromUri())) {
            useToast().warning(t('toastMessages.assetDropFailed'))
          }
          return
        }
      }
      onUploadComplete([item])
    }
  })

  useNodePaste(node, {
    fileFilter,
    onReject: options.onReject,
    allow_batch,
    onPaste: handleUploadBatch
  })

  const { openFileSelection } = useNodeFileInput(node, {
    fileFilter,
    onReject: options.onReject,
    allow_batch,
    accept,
    onSelect: handleUploadBatch
  })

  return {
    openFileSelection: () => {
      if (blockForSignUp()) return
      openFileSelection()
    },
    handleUpload
  }
}
