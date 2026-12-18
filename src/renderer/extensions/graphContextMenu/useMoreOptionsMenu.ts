import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'

import { getSlotLinkOptions } from '@/composables/graph/slotLinkMenu'
import {
  canHoldOutputName,
  convertOutputsToNamedLinks
} from '@/core/graph/namedOutputs/namedOutputs'
import { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import type {
  LGraph,
  LGraphCanvas,
  LGraphGroup,
  LLink
} from '@/lib/litegraph/src/litegraph'
import { useLinkDestinationNavigation } from '@/renderer/core/canvas/useLinkDestinationNavigation'
import { useNodeOutputsExport } from '@/platform/assets/integration/useNodeOutputsExport'
import { collectExtMenuActionsForActiveDoc } from '@/platform/extApi/registryAccess'
import type { ResolvedMenuAction } from '@/platform/extApi/registries'
import { selectedCanvasNodes } from '@/renderer/core/canvas/litegraph/selectionAdapter'
import { groupIdOf, idOf, linkIdOf } from '@/platform/nodeApi/shared/identities'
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

function buildExtMenuOptions(
  groupContext: LGraphGroup | null,
  selectedNodes: readonly LGraphNode[],
  node: LGraphNode | undefined
): MenuOption[] {
  const target = groupContext
    ? 'group'
    : selectedNodes.length > 1
      ? 'selection'
      : node
        ? 'node'
        : undefined
  if (!target) return []
  return collectExtMenuActionsForActiveDoc(target, {
    nodeId: node ? idOf(node) : undefined,
    selectedNodeIds: selectedNodes.flatMap((n) => idOf(n) ?? []),
    groupId: groupContext?.graph
      ? groupIdOf(groupContext.graph, groupContext)
      : undefined
  }).map((action) => extensionOption(action))
}

function extensionOption(
  action: ResolvedMenuAction,
  isCurrent?: () => boolean
): MenuOption {
  function guarded(run: () => unknown) {
    return () => {
      if (!isCurrent || isCurrent()) run()
    }
  }
  return {
    label: action.label,
    action: action.run && guarded(action.run),
    hasSubmenu: Boolean(action.children?.length),
    submenu: action.children?.map((child) => ({
      label: child.label,
      action: guarded(child.run)
    }))
  }
}

/** A saved link number can be reused after a load or in another graph. */
export function linkMenuOptions(
  canvas: LGraphCanvas,
  link: LLink
): MenuOption[] {
  const graph = canvas.graph
  if (!graph) return []
  const isCurrent = () =>
    useCanvasStore().canvas === canvas &&
    canvas.graph === graph &&
    graph.getLink(link.id) === link
  if (!isCurrent()) return []
  return collectExtMenuActionsForActiveDoc('link', {
    linkId: linkIdOf(link.id),
    selectedNodeIds: selectedCanvasNodes(canvas).flatMap((n) => idOf(n) ?? [])
  }).map((action) => extensionOption(action, isCurrent))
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

  function getSlotLinkSection(
    context: NodeOptionsContext | undefined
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
      { goTo: useLinkDestinationNavigation().goToSocketLinkDestination }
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
    const { canvas } = canvasStore
    const graph = canvasStore.currentGraph
    if (
      !groupContext &&
      canvas &&
      graph &&
      selectedNodes.value.some(
        (selected) =>
          canHoldOutputName(selected) &&
          selected.outputs.some((output) => output.links?.length)
      )
    ) {
      options.push({
        id: 'convertToNamedLinks',
        label: t('contextMenu.Convert to Named Links'),
        icon: 'icon-[lucide--tag]',
        action: () =>
          convertOutputsToNamedLinks(canvas, graph, selectedNodes.value)
      })
    }
    if (hasMultipleNodes.value) {
      options.push(...getMultipleNodesOptions())
      options.push(...getAlignmentOptions(node))
    }
    if (groupContext) {
      options.push(getFitGroupToNodesOption(groupContext))
    } else {
      options.push(...getNodeVisualOptions(states, bump, selectedNodes.value))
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

    options.push(...getSlotLinkSection(invocationContext.value))

    options.push(
      getDeleteOption(
        selectedNodes.value.some(
          (node) => node.removable === false || node.block_delete
        )
      )
    )

    options.push(
      ...buildExtMenuOptions(groupContext, selectedNodes.value, node)
    )

    return buildStructuredMenu(
      options,
      t('contextMenu.Extensions'),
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
