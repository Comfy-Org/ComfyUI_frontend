import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { jobPreviewAssetId } from '@/platform/assets/integration/jobPreviewAsset'
import { readLineageFile } from '@/platform/assets/lineage/assetLineageApi'
import {
  getJobDetail,
  rereadJobDetail,
} from '@/platform/queue/services/jobOutputCache'

type OpenableJob = Pick<TaskItemImpl, 'jobId' | 'previewOutput'>

function showNotFound() {
  useToast().error(t('projects.notFound.itemTitle'), {
    description: t('projects.notFound.itemMessage'),
  })
}

function showOpenFailed() {
  useToast().error(t('projects.assetOpenError'), {
    description: t('projects.errors.unknown'),
  })
}

/** The node or job output open in the asset details dialog over the canvas. */
export const useNodeOutputDetailsStore = defineStore(
  'nodeOutputDetails',
  () => {
    const asset = shallowRef<AssetItem>()
    let request = new AbortController()

    function startRequest() {
      request.abort()
      request = new AbortController()
      return request.signal
    }

    async function show(assetId: string, signal: AbortSignal) {
      const read = await readLineageFile(assetId, signal)
      if (signal.aborted) return
      if (read.status === 'ok') asset.value = read.data
      else if (read.status === 'hidden') showNotFound()
      else showOpenFailed()
    }

    async function open(assetId: string) {
      await show(assetId, startRequest())
    }

    async function openJobPreview({ jobId, previewOutput }: OpenableJob) {
      const signal = startRequest()
      if (!previewOutput) return showNotFound()
      for (const readDetail of [getJobDetail, rereadJobDetail]) {
        const detail = await readDetail(jobId)
        if (signal.aborted) return
        if (!detail) return showOpenFailed()
        const assetId = jobPreviewAssetId(detail, previewOutput)
        if (assetId) return show(assetId, signal)
      }
      showNotFound()
    }

    function close() {
      request.abort()
      asset.value = undefined
    }

    return { asset, open, openJobPreview, close }
  },
)
