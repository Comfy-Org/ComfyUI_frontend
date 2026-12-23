import { t } from '@/i18n'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { NodeMenuItemId } from '@/renderer/extensions/graphContextMenu/nodeMenu'
import {
  canHavePreview,
  chosenPreviewDisplay,
  previewFitsMedia,
  requestPreviewMediaFit,
  setPreviewDisplay,
  setPreviewFitsMedia,
} from '@/systems/nodePreviewSystem'
import type { PreviewDisplay } from '@/systems/nodePreviewSystem'

import { fitCanvasPreviewZone } from './subgraphActivityPreview'

const CHOICES = [
  {
    id: 'previewShown',
    display: 'shown',
    label: 'contextMenu.Show Preview Zone',
    icon: 'icon-[lucide--square-dashed]',
  },
  {
    id: 'previewHidden',
    display: 'hidden',
    label: 'contextMenu.Hide Preview',
    icon: 'icon-[lucide--eye-off]',
  },
  {
    id: 'previewAuto',
    display: 'auto',
    label: 'contextMenu.Show Preview Automatically',
    icon: 'icon-[lucide--eye]',
  },
] as const satisfies ReadonlyArray<{
  id: NodeMenuItemId
  display: PreviewDisplay
  label: string
  icon: string
}>

function choosePreviewDisplay(node: LGraphNode, display: PreviewDisplay) {
  setPreviewDisplay(node, display)
  if (display === 'shown' && !LiteGraph.vueNodesMode) fitCanvasPreviewZone(node)
  node.setDirtyCanvas(true, true)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

/** The preview displays the user can switch `node` to, other than its current one. */
export function previewDisplayChoices(node: LGraphNode): Array<{
  id: NodeMenuItemId
  label: string
  icon: string
  choose: () => void
}> {
  const current = chosenPreviewDisplay(node)
  if (current === 'auto' && !node.isSubgraphNode() && !canHavePreview(node))
    return []
  return CHOICES.filter(({ display }) => display !== current).map(
    ({ id, display, label, icon }) => ({
      id,
      label: t(label),
      icon,
      choose: () => choosePreviewDisplay(node, display),
    }),
  )
}

/** The choice to start or stop sizing `node` to its preview media while it is resized, offered only in Vue node mode and never started on a subgraph node. */
export function previewFitChoice(node: LGraphNode):
  | {
      id: NodeMenuItemId
      label: string
      icon: string
      choose: () => void
    }
  | undefined {
  if (!LiteGraph.vueNodesMode) return undefined
  if (previewFitsMedia(node))
    return {
      id: 'previewFit',
      label: t('contextMenu.Stop Fitting Preview to Image'),
      icon: 'icon-[lucide--ratio]',
      choose: () => {
        setPreviewFitsMedia(node, { fits: false })
        useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
      },
    }
  if (node.isSubgraphNode()) return undefined
  const display = chosenPreviewDisplay(node)
  if (display === 'hidden' || (display === 'auto' && !canHavePreview(node)))
    return undefined
  return {
    id: 'previewFit',
    label: t('contextMenu.Fit Preview to Image'),
    icon: 'icon-[lucide--ratio]',
    choose: () => {
      setPreviewFitsMedia(node, { fits: true })
      requestPreviewMediaFit(node)
    },
  }
}
