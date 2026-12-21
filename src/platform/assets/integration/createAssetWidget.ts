import { getAssetFilename } from '@comfyorg/assets-core/metadata'
import {
  assetFilenameSchema,
  assetItemSchema,
} from '@comfyorg/assets-core/schema'
import type {
  IBaseWidget,
  IWidgetAssetOptions,
} from '@comfyorg/graph-model/widgets'
import { fromZodError } from 'zod-validation-error'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useAssetBrowserDialog } from '@/platform/assets/composables/useAssetBrowserDialog'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

type WidgetWithNode = IBaseWidget & { node: LGraphNode }

interface CreateAssetWidgetParams {
  /** The node to add the widget to */
  node: LGraphNode
  /** The widget name */
  widgetName: string
  /** The node type to show in asset browser (may differ from node.comfyClass for PrimitiveNode) */
  nodeTypeForBrowser: string
  /** Input name for asset browser filtering (defaults to widgetName if not provided) */
  inputNameForBrowser?: string
  /** Default value for the widget */
  defaultValue?: string
}

interface CreateAssetWidgetOptionsParams {
  widgetName: string
  nodeTypeForBrowser: string
  inputNameForBrowser?: string
}

function hasOwnerNode(widget: IBaseWidget): widget is WidgetWithNode {
  return (
    'node' in widget && typeof widget.node === 'object' && widget.node !== null
  )
}

function createAssetWidgetOptions({
  widgetName,
  nodeTypeForBrowser,
  inputNameForBrowser,
}: CreateAssetWidgetOptionsParams): IWidgetAssetOptions {
  const inputName = inputNameForBrowser ?? widgetName
  const assetBrowserDialog = useAssetBrowserDialog()

  async function openModal(widget: IBaseWidget) {
    const toast = useToast()

    await assetBrowserDialog.show({
      nodeType: nodeTypeForBrowser,
      inputName,
      currentValue: String(widget.value ?? ''),
      pickingFor: hasOwnerNode(widget)
        ? {
            nodeId: String(widget.node.id),
            nodeTitle: widget.node.title,
            widgetName: widget.name,
          }
        : undefined,
      onAssetSelected: (asset) => {
        const validatedAsset = assetItemSchema.safeParse(asset)

        if (!validatedAsset.success) {
          console.error(
            'Invalid asset item:',
            fromZodError(validatedAsset.error).message,
          )
          toast.error(t('assetBrowser.invalidAsset'), {
            description: t('assetBrowser.invalidAssetDetail'),
          })
          return
        }

        const filename = getAssetFilename(validatedAsset.data)
        const validatedFilename = assetFilenameSchema.safeParse(filename)

        if (!validatedFilename.success) {
          console.error(
            'Invalid asset filename:',
            validatedFilename.error.issues,
            'for asset:',
            validatedAsset.data.id,
          )
          toast.error(t('assetBrowser.invalidFilename'), {
            description: t('assetBrowser.invalidFilenameDetail'),
          })
          return
        }

        const oldValue = widget.value
        widget.value = validatedFilename.data
        widget.callback?.(widget.value)
        if (hasOwnerNode(widget)) {
          widget.node.onWidgetChanged?.(
            widget.name,
            validatedFilename.data,
            oldValue,
            widget,
          )
        }
        if (oldValue !== validatedFilename.data) {
          useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
        }
      },
    })
  }

  return {
    openModal,
    nodeType: nodeTypeForBrowser,
  }
}

export function createAssetWidget(
  params: CreateAssetWidgetParams,
): IBaseWidget {
  const {
    node,
    widgetName,
    nodeTypeForBrowser,
    inputNameForBrowser,
    defaultValue,
  } = params

  const displayLabel = defaultValue ?? t('widgets.selectModel')
  const options = createAssetWidgetOptions({
    widgetName,
    nodeTypeForBrowser,
    inputNameForBrowser,
  })
  return node.addWidget('asset', widgetName, displayLabel, () => {}, options)
}
