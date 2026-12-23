import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import {
  LayerEditorDialogContent,
  LayerEditorDialogHeader,
  layerEditorDialogProps,
} from '@/renderer/extensions/layerEditor/composables/layerEditorDialog'
import { LAYER_EDITOR_DIALOG_KEY } from '@/renderer/extensions/layerEditor/layerEditorDialogKey'
import { useDialogStore } from '@/stores/dialogStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

export function useLayerEditor() {
  const openLayerEditor = (node: LGraphNode | null | undefined) => {
    if (!node) {
      console.error('[LayerEditor] No node provided')
      return
    }

    const imageUrls = useNodeOutputStore().getNodeImageUrls(node)
    if (!imageUrls || imageUrls.length < 2) {
      useToast().info(t('layerEditor.title'), {
        description: t('layerEditor.needsTwoImages'),
      })
      return
    }

    useDialogStore().showDialog({
      key: LAYER_EDITOR_DIALOG_KEY,
      headerComponent: LayerEditorDialogHeader,
      component: LayerEditorDialogContent,
      props: {
        node,
      },
      dialogComponentProps: layerEditorDialogProps,
    })
  }

  return {
    openLayerEditor,
  }
}
