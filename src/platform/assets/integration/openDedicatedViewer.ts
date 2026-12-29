import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import {
  getMediaTypeFromFilename,
  isHdrImageFilename,
} from '@comfyorg/shared-frontend-utils/formatUtil'
import { defineAsyncComponent } from 'vue'

import { LOAD3D_VIEWER_DIALOG_PROPS } from '@/extensions/core/load3d/components/load3dViewerDialog'
import { getAssetViewUrl } from '@/platform/assets/utils/assetUrlUtil'
import { openHdrViewer } from '@/services/hdrViewerService'
import { useDialogStore } from '@/stores/dialogStore'

const Load3dViewerContent = defineAsyncComponent(
  () => import('@/extensions/core/load3d/components/Load3dViewerContent.vue'),
)

/** Opens an HDR image or 3D model in its own viewer; false for any other file. */
export function openDedicatedViewer(
  asset: AssetItem,
  { skipThumbnail = false }: { skipThumbnail?: boolean } = {},
): boolean {
  if (isHdrImageFilename(asset.name)) {
    openHdrViewer(getAssetViewUrl(asset))
    return true
  }
  if (getMediaTypeFromFilename(asset.name) !== '3D') return false
  useDialogStore().showDialog({
    key: 'asset-3d-viewer',
    title: getAssetDisplayName(asset),
    component: Load3dViewerContent,
    props: {
      modelUrl: getAssetViewUrl(asset),
      skipThumbnail,
    },
    dialogComponentProps: LOAD3D_VIEWER_DIALOG_PROPS,
  })
  return true
}
