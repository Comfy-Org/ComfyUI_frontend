import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { getSlotLinkOptions } from '@/composables/graph/slotLinkMenu'
import { useSelectionState } from '@/composables/graph/useSelectionState'
import { useVueFeatureFlags } from '@/composables/useVueFeatureFlags'
import {
  canHoldOutputName,
  convertOutputsToNamedLinks,
} from '@/core/graph/namedOutputs/namedOutputs'
import { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraph, LGraphGroup } from '@/lib/litegraph/src/litegraph'
import { useNodeOutputsExport } from '@/platform/assets/integration/useNodeOutputsExport'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useLinkDestinationNavigation } from '@/renderer/core/canvas/useLinkDestinationNavigation'
import {
  CLASSIC_NODE_MENU,
  LITEGRAPH_NODE_MENU_SECTIONS,
  NODE_MENU_SECTIONS,
  getNodeMenuCallbackId,
} from '@/renderer/extensions/graphContextMenu/nodeMenu'
import type { NodeMenuProfile } from '@/renderer/extensions/graphContextMenu/nodeMenu'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import {
  shouldHideLinkedCoreMediaInputActions,
  shouldHideLinkedCoreMediaInputPreview,
} from '@/renderer/extensions/vueNodes/utils/linkedCoreMediaUtils'
import {
  clipspace,
  copyToClipspace,
  pasteFromClipspace,
} from '@/scripts/clipspace'
import { getExtraOptionsForWidget } from '@/services/litegraphService'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { isLGraphGroup } from '@/utils/litegraphUtil'

import { buildStructuredMenu } from './contextMenuConverter'
import type { MenuOption } from './menuOption'
import { useClassicNodeMenuOptions } from './useClassicNodeMenuOptions'
import { useGroupMenuOptions } from './useGroupMenuOptions'
import { useImageMenuOptions } from './useImageMenuOptions'
import { useNodeMenuOptions } from './useNodeMenuOptions'
import { useSelectionMenuOptions } from './useSelectionMenuOptions'

// Global singleton for NodeOptions component reference
let nodeOptionsInstance: null | NodeOptionsInstance = null

interface NodeOptionsContext {
  nodeId: NodeId
  widgetName?: string
  slot?: { graphId: LGraph['id']; direction: SlotDirection; index: number }
}

const invocationContext = ref<NodeOptionsContext>()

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
  context?: NodeOptionsContext,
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
  title?: string,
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
  instance: null | NodeOptionsInstance,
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
    computeSelectionFlags,
  } = useSelectionState()

  const canvasStore = useCanvasStore()
  const settingStore = useSettingStore()
  const nodeMenuStyle = computed(() => settingStore.get('Comfy.NodeMenu.Style'))
  const nodeOutputStore = useNodeOutputStore()
  const { can } = useProjectPermissions()

  const {
    getImageMenuOptions,
    getPreviewResolutionOption,
    getHowItWasMadeOption,
  } = useImageMenuOptions()
  const { hasMultipleOutputs } = useNodeOutputsExport()
  const {
    getNodeInfoOption,
    getNodeVisualOptions,
    getPinOption,
    getBypassOption,
    getRunBranchOption,
  } = useNodeMenuOptions()
  const classicMenuOptions = useClassicNodeMenuOptions()
  const {
    getFitGroupToNodesOption,
    getGroupColorOptions,
    getGroupModeOptions,
  } = useGroupMenuOptions()
  const {
    getBasicSelectionOptions,
    getMultipleNodesOptions,
    getSubgraphOptions,
    getAlignmentOptions,
    getDeleteOption,
  } = useSelectionMenuOptions()

  const hasSubgraphs = hasSubgraphsComputed
  const hasMultipleNodes = hasMultipleSelection

  const optionsVersion = ref(0)
  const bump = () => {
    optionsVersion.value++
  }

  function getSlotLinkSection(
    context: NodeOptionsContext | undefined,
  ): MenuOption[] {
    const slot = context?.slot
    const graph = canvasStore.currentGraph
    const canvas = canvasStore.canvas
    if (!slot || !canvas || graph?.id !== slot.graphId) return []
    const node = graph.getNodeById(context.nodeId)
    if (!node) return []
    return getSlotLinkOptions(
      canvas,
      graph,
      { node, slot: slot.index, direction: slot.direction },
      { goTo: useLinkDestinationNavigation().goToSocketLinkDestination },
    )
  }

  const menuOptions = computed((): MenuOption[] => {
    void optionsVersion.value
    const states = computeSelectionFlags()

    const selectedGroups = selectedItems.value.filter(isLGraphGroup)
    const groupContext: LGraphGroup | null =
      selectedGroups.length === 1 && selectedNodes.value.length === 0
        ? selectedGroups[0]
        : null
    const classic =
      nodeMenuStyle.value === 'classic' && selectedNodes.value.length > 0
    const profile = nodeMenuProfile(classic)
    const hasSubgraphsSelected = hasSubgraphs.value

    const node: LGraphNode | undefined =
      (invocationContext.value === undefined
        ? undefined
        : canvasStore.currentGraph?.getNodeById(
            invocationContext.value.nodeId,
          )) ?? selectedNodes.value.at(0)
    const hideLinkedInputActions = node
      ? shouldHideLinkedCoreMediaInputActions(node)
      : false
    const hideLinkedInputPreview = node
      ? shouldHideLinkedCoreMediaInputPreview(
          node,
          nodeOutputStore.getNodeOutputs(node),
        )
      : false
    const options: MenuOption[] = []

    options.push(
      ...getBasicSelectionOptions({
        canDuplicate: selectedItems.value.some(
          (item) => !(item instanceof LGraphNode) || item.clonable !== false,
        ),
      }),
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
        hasMultipleSelection: hasMultipleNodes.value,
      }),
    )
    const { canvas } = canvasStore
    const graph = canvasStore.currentGraph
    if (
      !groupContext &&
      canvas &&
      graph &&
      selectedNodes.value.some(
        (selected) =>
          canHoldOutputName(selected) &&
          selected.outputs.some((output) => output.links?.length),
      )
    ) {
      options.push({
        id: 'convertToNamedLinks',
        label: t('contextMenu.Convert to Named Links'),
        icon: 'icon-[lucide--tag]',
        action: () =>
          convertOutputsToNamedLinks(canvas, graph, selectedNodes.value),
      })
    }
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
        },
      })
    }
    if (node && isSingleNode.value && !shouldRenderVueNodes.value) {
      options.push({
        id: 'propertiesPanel',
        label: t('contextMenu.Properties Panel'),
        action: () => canvasStore.getCanvas().showShowNodePanel(node),
      })
    }
    if (node && classic) {
      options.push(classicMenuOptions.getModeOption(selectedNodes.value, bump))
      options.push(classicMenuOptions.getPropertiesOption(node, bump))
    }
    if (node instanceof SubgraphNode) {
      options.push({
        id: 'editSubgraphWidgets',
        label: t('contextMenu.Edit Subgraph Widgets'),
        action: () => usePropertiesPanelStore().openPanel('subgraph'),
      })
    }
    if (node && !clipspace.returnNode) {
      options.push({
        id: 'copyClipspace',
        label: t('contextMenu.Copy (Clipspace)'),
        action: () => copyToClipspace(node),
      })
      if (!hideLinkedInputActions && clipspace.current !== null)
        options.push({
          id: 'pasteClipspace',
          label: t('contextMenu.Paste (Clipspace)'),
          action: () => pasteFromClipspace(node),
        })
    }

    if (
      (hasImageNode.value && selectedNodes.value.length > 0) ||
      (isSingleNode.value && hasMultipleOutputs(selectedNodes.value[0]))
    ) {
      options.push(
        ...getImageMenuOptions(selectedNodes.value[0], {
          input: !hideLinkedInputActions,
          preview: !hideLinkedInputPreview,
        }),
      )
    }
    const previewResolutionOption =
      isSingleNode.value && !hideLinkedInputPreview
        ? getPreviewResolutionOption(selectedNodes.value[0])
        : undefined
    if (previewResolutionOption) options.push(previewResolutionOption)
    const howItWasMadeOption = isSingleNode.value
      ? getHowItWasMadeOption(selectedNodes.value[0])
      : undefined
    if (howItWasMadeOption) options.push(howItWasMadeOption)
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
              : undefined,
          }
        },
      )
      options.push(...widgetOptions)
    }

    options.push(...getSlotLinkSection(invocationContext.value))

    options.push(
      getDeleteOption(
        selectedNodes.value.some(
          (node) => node.removable === false || node.block_delete,
        ),
      ),
    )

    return buildStructuredMenu(options, t, profile)
  })

  function nodeMenuProfile(classic: boolean): NodeMenuProfile {
    if (classic) return CLASSIC_NODE_MENU
    if (nodeMenuStyle.value === 'standard' || shouldRenderVueNodes.value)
      return { layout: NODE_MENU_SECTIONS }
    return { layout: LITEGRAPH_NODE_MENU_SECTIONS }
  }

  const menuOptionsWithSubmenu = computed(() =>
    menuOptions.value.filter((option) => option.hasSubmenu && option.submenu),
  )

  return {
    menuOptions,
    nodeMenuStyle,
    invocationContext,
    menuOptionsWithSubmenu,
    bump,
    hasSubgraphs,
    registerNodeOptionsInstance,
  }
}
