import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'

import {
  getSlotLinksToHide,
  hideLinks
} from '@/lib/litegraph/src/canvas/linkVisibility'
import { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraph, LGraphGroup } from '@/lib/litegraph/src/litegraph'
import { slotLinkIds } from '@/lib/litegraph/src/node/slotLinks'
import { useNodeOutputsExport } from '@/platform/assets/integration/useNodeOutputsExport'
import { getNodeRepairItems } from '@/platform/graphRepair/repairMenu'
import type { RepairMenuItem } from '@/platform/graphRepair/repairMenu'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  shouldHideLinkedCoreMediaInputActions,
  shouldHideLinkedCoreMediaInputPreview
} from '@/renderer/extensions/vueNodes/utils/linkedCoreMediaUtils'
import { getExtraOptionsForWidget } from '@/services/litegraphService'
import {
  CLASSIC_NODE_MENU_SECTIONS,
  NODE_MENU_SECTIONS,
  getNodeMenuCallbackId
} from '@/renderer/extensions/graphContextMenu/nodeMenu'
import {
  clipspace,
  copyToClipspace,
  pasteFromClipspace
} from '@/scripts/clipspace'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { isLGraphGroup } from '@/utils/litegraphUtil'

import { buildStructuredMenu } from './contextMenuConverter'
import { useGroupMenuOptions } from './useGroupMenuOptions'
import { useImageMenuOptions } from './useImageMenuOptions'
import { useNodeMenuOptions } from './useNodeMenuOptions'
import { useSelectionMenuOptions } from './useSelectionMenuOptions'
import type { MenuOption } from './menuOption'
import { useSelectionState } from '@/composables/graph/useSelectionState'
import { useVueFeatureFlags } from '@/composables/useVueFeatureFlags'

// Global singleton for NodeOptions component reference
let nodeOptionsInstance: null | NodeOptionsInstance = null

interface NodeOptionsContext {
  nodeId: NodeId
  widgetName?: string
  slot?: { graphId: LGraph['id']; direction: SlotDirection; index: number }
}

const invocationContext = ref<NodeOptionsContext>()

function toRepairMenuOptions(items: readonly RepairMenuItem[]): MenuOption[] {
  return items.map((item) => ({
    id: `repair:${item.id}`,
    label: item.label,
    action: item.action
  }))
}

/**
 * Toggle the node options popover
 * @param event - The trigger event
 */
export function toggleNodeOptions(event: Event) {
  invocationContext.value = undefined
  if (nodeOptionsInstance?.toggle) {
    nodeOptionsInstance.toggle(event)
  }
}

/**
 * Show the node options popover (always shows, doesn't toggle)
 * Use this for contextmenu events where we always want to show at the new position
 * @param event - The trigger event (must be MouseEvent for position)
 */
export function showNodeOptions(
  event: MouseEvent,
  context?: NodeOptionsContext
) {
  invocationContext.value = context
  if (nodeOptionsInstance?.show) {
    nodeOptionsInstance.show(event)
  }
}

/**
 * Check if the node options menu is currently open
 */
export function isNodeOptionsOpen(): boolean {
  return nodeOptionsInstance?.isOpen.value ?? false
}

interface NodeOptionsInstance {
  toggle: (event: Event) => void
  show: (event: MouseEvent) => void
  showItems: (items: MenuItem[], event: Event, title?: string) => void
  hide: () => void
  isOpen: Ref<boolean>
}

/** Shows `items` under `title` in the graph's Vue menu at `event`; false when no menu is mounted. */
export function showGraphMenuItems(
  items: MenuItem[],
  event: Event,
  title?: string
): boolean {
  if (!nodeOptionsInstance) return false
  nodeOptionsInstance.showItems(items, event, title)
  return true
}

/**
 * Register the NodeOptions component instance
 * @param instance - The NodeOptions component instance
 */
export function registerNodeOptionsInstance(
  instance: null | NodeOptionsInstance
) {
  nodeOptionsInstance = instance
}

export function useMoreOptionsMenu() {
  const { t } = useI18n()
  const { shouldRenderVueNodes } = useVueFeatureFlags()
  const {
    selectedItems,
    selectedNodes,
    canOpenNodeInfo,
    openNodeInfo,
    hasSubgraphs: hasSubgraphsComputed,
    hasImageNode,
    hasOutputNodesSelected,
    hasMultipleSelection,
    isSingleNode,
    computeSelectionFlags
  } = useSelectionState()

  const canvasStore = useCanvasStore()
  const nodeOutputStore = useNodeOutputStore()
  const { can } = useProjectPermissions()

  const { getImageMenuOptions, getPreviewResolutionOption } =
    useImageMenuOptions()
  const { hasMultipleOutputs } = useNodeOutputsExport()
  const {
    getNodeInfoOption,
    getNodeVisualOptions,
    getPinOption,
    getBypassOption,
    getRunBranchOption
  } = useNodeMenuOptions()
  const {
    getFitGroupToNodesOption,
    getGroupColorOptions,
    getGroupModeOptions
  } = useGroupMenuOptions()
  const {
    getBasicSelectionOptions,
    getMultipleNodesOptions,
    getSubgraphOptions,
    getAlignmentOptions,
    getDeleteOption
  } = useSelectionMenuOptions()

  const hasSubgraphs = hasSubgraphsComputed
  const hasMultipleNodes = hasMultipleSelection

  const optionsVersion = ref(0)
  const bump = () => {
    optionsVersion.value++
  }

  function slotLinksToHide(context: NodeOptionsContext | undefined) {
    const slot = context?.slot
    const graph = canvasStore.currentGraph
    if (!slot || graph?.id !== slot.graphId) return
    const node = graph.getNodeById(context.nodeId)
    if (!node) return
    const scope = graphScopeOf(graph)
    const toHide = getSlotLinksToHide(
      scope,
      slot.direction,
      slotLinkIds(graph, node.id, slot.direction, slot.index)
    )
    return toHide && { ...toHide, scope }
  }

  function getHideSlotLinksOption(
    context: NodeOptionsContext | undefined
  ): MenuOption | undefined {
    const toHide = slotLinksToHide(context)
    if (!toHide) return
    return {
      id: 'hideSlotLinks',
      label: toHide.label,
      action: () => {
        const current = slotLinksToHide(context)
        const canvas = canvasStore.canvas
        if (current && canvas) hideLinks(canvas, current.scope, current.linkIds)
      }
    }
  }

  const menuOptions = computed((): MenuOption[] => {
    void optionsVersion.value
    const states = computeSelectionFlags()

    const selectedGroups = selectedItems.value.filter(isLGraphGroup)
    const groupContext: LGraphGroup | null =
      selectedGroups.length === 1 && selectedNodes.value.length === 0
        ? selectedGroups[0]
        : null
    const hasSubgraphsSelected = hasSubgraphs.value

    const node: LGraphNode | undefined =
      (invocationContext.value === undefined
        ? undefined
        : canvasStore.currentGraph?.getNodeById(
            invocationContext.value.nodeId
          )) ?? selectedNodes.value.at(0)
    const hideLinkedInputActions = node
      ? shouldHideLinkedCoreMediaInputActions(node)
      : false
    const hideLinkedInputPreview = node
      ? shouldHideLinkedCoreMediaInputPreview(
          node,
          nodeOutputStore.getNodeOutputs(node)
        )
      : false
    const options: MenuOption[] = []

    options.push(
      ...getBasicSelectionOptions({
        canDuplicate: selectedItems.value.some(
          (item) => !(item instanceof LGraphNode) || item.clonable !== false
        )
      })
    )

    if (hasOutputNodesSelected.value && can('project.queue', 'write_own')) {
      const runBranch = getRunBranchOption()
      options.push(runBranch)
    }
    if (!groupContext) {
      const pin = getPinOption(states, bump)
      const bypass = getBypassOption(bump)
      options.push(pin)
      options.push(bypass)
    }
    if (groupContext) {
      const groupModes = getGroupModeOptions(groupContext, bump)
      options.push(...groupModes)
    }
    options.push(
      ...getSubgraphOptions({
        hasSubgraphs: hasSubgraphsSelected,
        hasMultipleSelection: hasMultipleNodes.value
      })
    )
    if (hasMultipleNodes.value) {
      options.push(...getMultipleNodesOptions())
      options.push(...getAlignmentOptions(node))
    }
    if (groupContext) {
      options.push(getFitGroupToNodesOption(groupContext))
    } else {
      options.push(...getNodeVisualOptions(states, bump))
    }

    if (canOpenNodeInfo.value) {
      options.push(getNodeInfoOption(openNodeInfo))
    }
    if (groupContext) {
      options.push(getGroupColorOptions(groupContext, bump))
    }

    if (node?.hasAdvancedWidgets()) {
      options.push({
        id: 'advanced',
        label: node.showAdvanced
          ? t('contextMenu.Hide Advanced')
          : t('contextMenu.Show Advanced'),
        action: () => {
          node.graph?.beforeChange()
          for (const selected of selectedNodes.value) selected.toggleAdvanced()
          node.graph?.afterChange()
          bump()
        }
      })
    }
    if (node && isSingleNode.value && !shouldRenderVueNodes.value) {
      options.push({
        id: 'propertiesPanel',
        label: t('contextMenu.Properties Panel'),
        action: () => canvasStore.getCanvas().showShowNodePanel(node)
      })
    }
    if (node instanceof SubgraphNode) {
      options.push({
        id: 'editSubgraphWidgets',
        label: t('contextMenu.Edit Subgraph Widgets'),
        action: () => usePropertiesPanelStore().openPanel('subgraph')
      })
    }
    if (node && !clipspace.returnNode) {
      options.push({
        id: 'copyClipspace',
        label: t('contextMenu.Copy (Clipspace)'),
        action: () => copyToClipspace(node)
      })
      if (!hideLinkedInputActions && clipspace.current !== null)
        options.push({
          id: 'pasteClipspace',
          label: t('contextMenu.Paste (Clipspace)'),
          action: () => pasteFromClipspace(node)
        })
    }

    if (
      (hasImageNode.value && selectedNodes.value.length > 0) ||
      (isSingleNode.value && hasMultipleOutputs(selectedNodes.value[0]))
    ) {
      options.push(
        ...getImageMenuOptions(selectedNodes.value[0], {
          input: !hideLinkedInputActions,
          preview: !hideLinkedInputPreview
        })
      )
    }
    const previewResolutionOption =
      isSingleNode.value && !hideLinkedInputPreview
        ? getPreviewResolutionOption(selectedNodes.value[0])
        : undefined
    if (previewResolutionOption) options.push(previewResolutionOption)
    const widgetName = invocationContext.value?.widgetName
    const widget = node?.widgets?.find((w) => w.name === widgetName)
    if (node && widget) {
      const widgetOptions = getExtraOptionsForWidget(node, widget).map(
        (item) => {
          const callback = item.callback
          return {
            id: callback
              ? (getNodeMenuCallbackId(callback) ?? undefined)
              : undefined,
            label: item.content,
            disabled: item.disabled,
            action: callback
              ? () => Reflect.apply(callback, undefined, [])
              : undefined
          }
        }
      )
      options.push(...widgetOptions)
    }

    const hideSlotLinks = getHideSlotLinksOption(invocationContext.value)
    if (hideSlotLinks) options.push(hideSlotLinks)

    if (node && !groupContext && canvasStore.canvas) {
      options.push(
        ...toRepairMenuOptions(getNodeRepairItems(canvasStore.canvas, node))
      )
    }

    options.push(
      getDeleteOption(
        selectedNodes.value.some(
          (node) => node.removable === false || node.block_delete
        )
      )
    )

    return buildStructuredMenu(
      options,
      {
        extensions: t('contextMenu.Extensions'),
        repair: t('contextMenu.Repair')
      },
      shouldRenderVueNodes.value
        ? NODE_MENU_SECTIONS
        : CLASSIC_NODE_MENU_SECTIONS
    )
  })

  const menuOptionsWithSubmenu = computed(() =>
    menuOptions.value.filter((option) => option.hasSubmenu && option.submenu)
  )

  return {
    menuOptions,
    invocationContext,
    menuOptionsWithSubmenu,
    bump,
    hasSubgraphs,
    registerNodeOptionsInstance
  }
}
