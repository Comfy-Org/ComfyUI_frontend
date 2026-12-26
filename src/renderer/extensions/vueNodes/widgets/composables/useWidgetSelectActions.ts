import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { UploadImageResponse } from '@comfyorg/ingest-types'
import type { MediaSelectionLimits } from '@comfyorg/object-info-parser'
import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { toValue } from 'vue'
import type { MaybeRefOrGetter, Ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { t } from '@/i18n'
import { resolveWidgetValueAsset } from '@/platform/assets/integration/resolveWidgetValueAsset'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { FormDropdownItem } from '@/renderer/extensions/vueNodes/widgets/components/form/dropdown/types'
import { setWidgetValue } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { api } from '@/scripts/api'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { parseImageWidgetValue } from '@/utils/imageUtil'
import {
  isExtensionlessVideo,
  isUntypedOrVideoWithoutExtension,
  appendToMediaSelection,
  toMediaSelection,
} from '@/utils/mediaUploadUtil'
import { isResultItemType } from '@/utils/typeGuardUtil'
import { uploadTimeoutMs } from '@/utils/uploadTimeout'

const BYTES_PER_MB = 1024 * 1024
interface UploadResponse extends UploadImageResponse {
  asset?: { preview_id?: string }
}

function buildUploadErrorMessage(resp: Response) {
  if (resp.status === 413) {
    const maxUploadSize = api.getServerFeature<number>(
      ServerFeatureFlag.MAX_UPLOAD_SIZE,
    )
    return typeof maxUploadSize === 'number' && maxUploadSize > 0
      ? t('g.uploadFileTooLargeWithLimit', {
          limit: Math.round(maxUploadSize / BYTES_PER_MB),
        })
      : t('g.uploadFileTooLarge')
  }

  return t('g.uploadFailed', {
    reason: resp.statusText || `HTTP ${resp.status}`,
  })
}

function toUploadedPath({ subfolder, name }: UploadResponse) {
  return subfolder ? `${subfolder}/${name}` : name
}

function addMissingOptionValues(id: WidgetId, paths: (string | undefined)[]) {
  const values = useWidgetValueStore().getWidget(id)?.options.values
  if (!Array.isArray(values)) return
  for (const path of paths) if (!values.includes(path)) values.push(path)
}

interface UseWidgetSelectActionsOptions {
  modelValue: Ref<string | string[] | undefined>
  dropdownItems: MaybeRefOrGetter<readonly FormDropdownItem[]>
  widgetId: MaybeRefOrGetter<WidgetId>
  uploadFolder: MaybeRefOrGetter<ResultItemType | undefined>
  uploadSubfolder: MaybeRefOrGetter<string | undefined>
  locatorId?: MaybeRefOrGetter<NodeLocatorId | undefined>
  videoOnly?: MaybeRefOrGetter<boolean>
  selectionLimits?: MaybeRefOrGetter<MediaSelectionLimits | undefined>
}

export function useWidgetSelectActions(options: UseWidgetSelectActionsOptions) {
  const { modelValue, dropdownItems } = options
  const toast = useToast()
  const { wrapWithErrorHandlingAsync } = useErrorHandling()

  function setPreviewImage(image: ResultItem) {
    const locatorId = toValue(options.locatorId)
    if (locatorId)
      useNodeOutputStore().nodeOutputs[locatorId] = { images: [image] }
  }

  const showHdrPreviewIfApplicable = wrapWithErrorHandlingAsync(
    async (widgetValue: string | string[] | undefined) => {
      if (typeof widgetValue !== 'string' || !widgetValue) return
      const { filename, subfolder, type } = parseImageWidgetValue(widgetValue)
      if (!isHdrImageFilename(filename)) return

      const asset = await resolveWidgetValueAsset(widgetValue)
      if (!asset?.preview_id || modelValue.value !== widgetValue) return

      setPreviewImage({
        filename,
        preview_id: asset.preview_id,
        subfolder,
        type: isResultItemType(type) ? type : undefined,
      })
    },
  )

  void showHdrPreviewIfApplicable(modelValue.value)

  function itemName(id: string) {
    return toValue(dropdownItems).find((item) => item.id === id)?.name
  }

  function updateSelectedItems(selectedItems: Set<string>) {
    const limits = toValue(options.selectionLimits)
    const listedNames = new Set(toValue(dropdownItems).map(({ name }) => name))
    const names = [
      ...toMediaSelection(modelValue.value).filter(
        (name) => !listedNames.has(name),
      ),
      ...[...selectedItems].flatMap((id) => itemName(id) ?? []),
    ].slice(-(limits?.max ?? 1))
    if (limits) {
      modelValue.value = names
    } else {
      modelValue.value = names[0]
      void showHdrPreviewIfApplicable(names[0])
    }
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
  }

  async function uploadFile(
    file: File,
    timeoutMs: number,
    isPasted: boolean = false,
    formFields: Partial<{ type: ResultItemType }> = {},
  ) {
    const body = new FormData()
    body.append('image', file)
    if (isPasted) body.append('subfolder', 'pasted')
    else {
      const subfolder = toValue(options.uploadSubfolder)
      if (subfolder) body.append('subfolder', subfolder)
    }
    if (formFields.type) body.append('type', formFields.type)

    const resp = await api.fetchApi('/upload/image', {
      method: 'POST',
      body,
      timeoutMs,
    })

    if (resp.status !== 200) {
      toast.warning(buildUploadErrorMessage(resp))
      return null
    }

    const data: UploadResponse = await resp.json()

    if (formFields.type === 'input' || (!formFields.type && !isPasted)) {
      await useAssetsStore().inputAssets.invalidate()
    }

    return data
  }

  async function uploadFiles(files: File[]): Promise<UploadResponse[]> {
    const folder = toValue(options.uploadFolder) ?? 'input'
    const timeoutMs = uploadTimeoutMs(files)
    const uploadPromises = files.map((file) =>
      uploadFile(file, timeoutMs, false, { type: folder }),
    )
    return (await Promise.all(uploadPromises)).filter((data) => !!data)
  }

  function showUploadPreview(upload: UploadResponse) {
    if (!upload.asset?.preview_id) return
    setPreviewImage({
      filename: upload.name,
      preview_id: upload.asset.preview_id,
      subfolder: upload.subfolder,
      type: isResultItemType(upload.type) ? upload.type : undefined,
    })
  }

  const handleFilesUpdate = wrapWithErrorHandlingAsync(
    async (files: File[]) => {
      if (blockForSignUp()) return
      if (files.length === 0) return
      const isRejectedVideo = toValue(options.videoOnly)
        ? isUntypedOrVideoWithoutExtension
        : isExtensionlessVideo
      if (files.some(isRejectedVideo)) {
        toast.warning(t('g.videoFilenameExtensionRequired'))
        return
      }

      const uploadedResponses = await uploadFiles(files)
      const uploadedPaths = uploadedResponses.map(toUploadedPath)

      if (uploadedPaths.length === 0) {
        toast.warning(t('toastMessages.fileUploadFailed'))
        return
      }

      const id = toValue(options.widgetId)
      addMissingOptionValues(id, uploadedPaths)
      const limits = toValue(options.selectionLimits)
      if (limits) {
        modelValue.value = appendToMediaSelection(
          modelValue.value,
          toMediaSelection(uploadedPaths),
          limits.max,
        )
      } else {
        const [uploadedPath] = uploadedPaths
        if (modelValue.value === uploadedPath) setWidgetValue(id, uploadedPath)
        else modelValue.value = uploadedPath
        showUploadPreview(uploadedResponses[0])
      }

      useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
    },
  )

  return {
    updateSelectedItems,
    handleFilesUpdate,
  }
}
