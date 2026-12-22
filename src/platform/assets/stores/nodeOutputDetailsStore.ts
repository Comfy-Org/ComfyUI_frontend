import type { AssetItem } from '@comfyorg/assets-core/schema'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { mapOutputFileToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'
import { readLineageFile } from '@/platform/assets/lineage/assetLineageApi'

/** The node output open in the asset details dialog over the canvas. */
export const useNodeOutputDetailsStore = defineStore(
  'nodeOutputDetails',
  () => {
    const asset = shallowRef<AssetItem>()
    let request = new AbortController()

    async function open(assetId: string) {
      request.abort()
      request = new AbortController()
      const { signal } = request
      const read = await readLineageFile(assetId, signal)
      if (signal.aborted) return
      if (read.status === 'ok') {
        asset.value = mapOutputFileToAssetItem(read.data)
        return
      }
      if (read.status === 'hidden') {
        useToast().error(t('projects.notFound.itemTitle'), {
          description: t('projects.notFound.itemMessage'),
        })
        return
      }
      useToast().error(t('projects.assetOpenError'), {
        description: t('projects.errors.unknown'),
      })
    }

    function close() {
      request.abort()
      asset.value = undefined
    }

    return { asset, open, close }
  },
)
