<template>
  <div ref="toolboxRef" class="pointer-events-none fixed top-0 left-0 z-40">
    <Transition name="slide-up">
      <div
        v-if="visible"
        data-selection-toolbox
        data-testid="selection-toolbox"
        class="selection-toolbox pointer-events-auto floating-panel"
        @wheel="canvasInteractions.forwardEventToCanvas"
      >
        <TooltipProvider>
          <AskAgentComposer
            v-if="agentComposerOpen && canAskAgent"
            :from-width="agentComposerFromWidth"
            @close="agentComposerOpen = false"
          />
          <OutputNameField
            v-else-if="nameField"
            :key="nameField.key"
            :value="nameField.value"
            @submit="submitName"
            @cancel="closeName"
          />
          <div v-else class="flex h-8 gap-1">
            <template v-if="hasLinkSelection">
              <SlotLinkActions
                v-if="slotLinkOptions.length"
                :options="slotLinkOptions"
              />
              <template v-else-if="hasSelectedLinks">
                <LinkDestinationButton />
                <ToolboxButton
                  v-if="linksHidden"
                  :label="$t('commands.Comfy_Canvas_ShowSelectedLinks.label')"
                  icon="icon-[lucide--eye]"
                  @click="
                    commandStore.execute('Comfy.Canvas.ShowSelectedLinks')
                  "
                />
                <ToolboxButton
                  v-else
                  :label="$t('commands.Comfy_Canvas_HideSelectedLinks.label')"
                  icon="icon-[lucide--eye-off]"
                  @click="
                    commandStore.execute('Comfy.Canvas.HideSelectedLinks')
                  "
                />
                <ToolboxButton
                  :label="$t('commands.Comfy_Canvas_DeleteSelectedLinks.label')"
                  icon="icon-[lucide--trash-2]"
                  @click="
                    commandStore.execute('Comfy.Canvas.DeleteSelectedLinks')
                  "
                />
              </template>
            </template>
            <template v-else>
              <ToolboxButton
                v-if="isDeletable"
                :label="$t('commands.Comfy_Canvas_DeleteSelectedItems.label')"
                icon="icon-[lucide--trash-2]"
                @click="
                  commandStore.execute('Comfy.Canvas.DeleteSelectedItems')
                "
              />
              <VerticalDivider v-if="canOpenNodeInfo && hasAnySelection" />
              <ToolboxButton
                v-if="canOpenNodeInfo"
                :label="$t('g.info')"
                icon="icon-[lucide--info]"
                @click="onInfoClick"
              />

              <ColorPickerButton v-if="hasAnySelection" />
              <TidyUpButton v-if="hasMultipleSelection" v-model:lift="lift" />
              <AlignButton v-if="hasMultipleSelection" />
              <ToolboxButton
                v-if="hasMultipleSelection"
                :label="$t('g.frameNodes')"
                icon="icon-[lucide--frame]"
                @click="frameNodes"
              />
              <ToolboxButton
                v-if="isSingleSubgraph"
                :label="$t('commands.Comfy_Graph_UnpackSubgraph.label')"
                icon="icon-[lucide--expand]"
                @click="commandStore.execute('Comfy.Graph.UnpackSubgraph')"
              />
              <ToolboxButton
                v-else-if="hasAnySelection"
                :label="$t('commands.Comfy_Graph_ConvertToSubgraph.label')"
                icon="icon-[lucide--shrink]"
                size="icon"
                @click="commandStore.execute('Comfy.Graph.ConvertToSubgraph')"
              />
              <template v-if="isSingleSubgraph">
                <ToolboxButton
                  :label="$t('commands.Comfy_Graph_EditSubgraphWidgets.label')"
                  icon="icon-[lucide--settings-2]"
                  @click="propertiesPanelStore.openPanel('subgraph')"
                />
                <ToolboxButton
                  :label="$t('commands.Comfy_PublishSubgraph.label')"
                  icon="icon-[lucide--book-open]"
                  @click="commandStore.execute('Comfy.PublishSubgraph')"
                />
              </template>
              <ToolboxButton
                v-if="isSingleImageNode"
                :label="$t('commands.Comfy_MaskEditor_OpenMaskEditor.label')"
                icon="icon-[comfy--mask]"
                @click="commandStore.execute('Comfy.MaskEditor.OpenMaskEditor')"
              />
              <VerticalDivider v-if="hasAnySelection && showBypass" />

              <ToolboxButton
                v-if="showBypass"
                :label="
                  $t('commands.Comfy_Canvas_ToggleSelectedNodes_Bypass.label')
                "
                icon="icon-[lucide--redo-dot]"
                class="hover:bg-secondary"
                @click="
                  commandStore.execute(
                    'Comfy.Canvas.ToggleSelectedNodes.Bypass',
                  )
                "
              />
              <ToolboxButton
                v-if="hasAnySelection && isRefreshable"
                :label="$t('g.refreshNode')"
                icon="icon-[lucide--refresh-cw]"
                @click="refreshSelected"
              />
              <ToolboxButton
                v-if="hasAny3DNodeSelected"
                :label="$t('commands.Comfy_3DViewer_Open3DViewer.label')"
                icon="icon-[lucide--pencil]"
                @click="commandStore.execute('Comfy.3DViewer.Open3DViewer')"
              />

              <ToolboxButton
                v-for="command in extensionToolboxCommands"
                :key="command.id"
                :label="
                  st(
                    `commands.${normalizeI18nKey(command.id)}.label`,
                    command.label ?? '',
                  )
                "
                :icon="command.icon"
                @click="commandStore.execute(command.id)"
              />
              <AskAgentButton v-if="canAskAgent" @click="openAgentComposer" />
              <NodeAssistantButton v-if="isPrototype" />
              <ExecuteButton
                v-if="
                  hasOutputNodesSelected && can('project.queue', 'write_own')
                "
              />
              <ToolboxButton
                :label="$t('g.moreOptions')"
                icon="icon-[lucide--more-vertical]"
                @click="toggleNodeOptions"
              />
            </template>
          </div>
        </TooltipProvider>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import VerticalDivider from '@comfyorg/design-system/common/VerticalDivider'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import type { ComfyCommandImpl } from '@comfyorg/keybindings/commandStore'
import { useTelemetry } from '@comfyorg/telemetry'
import { computed, ref, watch } from 'vue'

import AlignButton from '@/components/graph/selectionToolbox/AlignButton.vue'
import AskAgentButton from '@/components/graph/selectionToolbox/AskAgentButton.vue'
import AskAgentComposer from '@/components/graph/selectionToolbox/AskAgentComposer.vue'
import ColorPickerButton from '@/components/graph/selectionToolbox/ColorPickerButton.vue'
import ExecuteButton from '@/components/graph/selectionToolbox/ExecuteButton.vue'
import LinkDestinationButton from '@/components/graph/selectionToolbox/LinkDestinationButton.vue'
import OutputNameField from '@/components/graph/selectionToolbox/OutputNameField.vue'
import SlotLinkActions from '@/components/graph/selectionToolbox/SlotLinkActions.vue'
import TidyUpButton from '@/components/graph/selectionToolbox/TidyUpButton.vue'
import ToolboxButton from '@/components/graph/selectionToolbox/ToolboxButton.vue'
import { useSelectionToolboxPosition } from '@/composables/canvas/useSelectionToolboxPosition'
import {
  getSlotLinkOptions,
  reportNameTakeover,
} from '@/composables/graph/slotLinkMenu'
import { useFrameNodes } from '@/composables/graph/useFrameNodes'
import { useSelectionState } from '@/composables/graph/useSelectionState'
import { useRefreshableSelection } from '@/composables/useRefreshableSelection'
import {
  closeNameField,
  nameFieldValue,
  submitNameField,
} from '@/core/graph/namedOutputs/nameField'
import { useNameFieldStore } from '@/core/graph/namedOutputs/nameFieldStore'
import { st } from '@/i18n'
import {
  areSelectedLinksHidden,
  getSelectedLinkIds,
  getSelectedSocket,
} from '@/lib/litegraph/src/canvas/linkSelection'
import { isCloud } from '@/platform/distribution/types'
import { useExtensionService } from '@/platform/extensions/services/extensionService'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import NodeAssistantButton from '@/prototypes/des1417/frame/NodeAssistantButton.vue'
import { isPrototypeFrame } from '@/prototypes/des1417/protoMode'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useLinkDestinationNavigation } from '@/renderer/core/canvas/useLinkDestinationNavigation'
import { toggleNodeOptions } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { useLinkSelectionStore } from '@/stores/linkSelectionStore'
import { normalizeI18nKey } from '@/utils/formatUtil'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

const isPrototype = isPrototypeFrame()
const commandStore = useCommandStore()
const { can } = useProjectPermissions()
const canvasStore = useCanvasStore()
const extensionService = useExtensionService()
const canvasInteractions = useCanvasInteractions()
const linkSelectionStore = useLinkSelectionStore()
const propertiesPanelStore = usePropertiesPanelStore()
const { frameNodes } = useFrameNodes()
const { isRefreshable, refreshSelected } = useRefreshableSelection()
const { goToSocketLinkDestination } = useLinkDestinationNavigation()

const toolboxRef = ref<HTMLElement | undefined>()
const lift = ref(0)
const { visible } = useSelectionToolboxPosition(toolboxRef, lift)
const agentPanelStore = useAgentPanelStore()
const workflowStore = useWorkflowStore()
const agentComposerOpen = ref(false)
const agentComposerFromWidth = ref<number>()
watch(visible, (shown) => {
  if (!shown) agentComposerOpen.value = false
})

const extensionToolboxCommands = computed<ComfyCommandImpl[]>(() => {
  const commandIds = new Set<string>(
    canvasStore.selectedItems
      .map(
        (item) =>
          extensionService
            .invokeExtensions('getSelectionToolboxCommands', item)
            .flat() as string[],
      )
      .flat(),
  )
  return Array.from(commandIds)
    .map((commandId) => commandStore.getCommand(commandId))
    .filter((command): command is ComfyCommandImpl => command !== undefined)
})

const {
  selectedItems,
  hasAnySelection,
  hasGroupedNodesSelection,
  hasMultipleSelection,
  isSingleNode,
  isSingleSubgraph,
  isSingleImageNode,
  hasAny3DNodeSelected,
  hasOutputNodesSelected,
  canOpenNodeInfo,
  openNodeInfo,
} = useSelectionState()

const showBypass = computed(
  () =>
    isSingleNode.value ||
    isSingleSubgraph.value ||
    hasMultipleSelection.value ||
    hasGroupedNodesSelection.value,
)
const hasAnyNodeSelected = computed(() =>
  selectedItems.value.some(isLGraphNode),
)
// Cloud only for now: the local agent ships it after its own release check.
const canAskAgent = computed(
  () => isCloud && agentPanelStore.enabled && hasAnyNodeSelected.value,
)

watch(
  () =>
    selectedItems.value
      .map((item) =>
        isLGraphNode(item)
          ? `N:${workflowStore.nodeToNodeLocatorId(item)}`
          : `O:${String(item.id ?? '')}`,
      )
      .join(','),
  () => {
    agentComposerOpen.value = false
  },
)

function openAgentComposer(): void {
  agentComposerFromWidth.value =
    toolboxRef.value?.querySelector<HTMLElement>(
      '.selection-toolbox',
    )?.clientWidth
  agentComposerOpen.value = true
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'selection_toolbox_ask_agent_opened',
    element_group: 'selection_toolbox',
  })
}
const hasLinkSelection = computed(
  () => !hasAnySelection.value && linkSelectionStore.selection !== null,
)

const isDeletable = computed(() =>
  selectedItems.value.some((item) => item.removable !== false),
)

const hasSelectedLinks = computed(() => {
  const graph = canvasStore.canvas?.graph
  return (
    !!linkSelectionStore.selection &&
    !!graph &&
    getSelectedLinkIds(graph).length > 0
  )
})

const nameFieldStore = useNameFieldStore()

const nameField = computed(() => {
  const target = nameFieldStore.target
  const graph = canvasStore.canvas?.graph
  if (!target || !graph) return undefined
  const key =
    target.kind === 'output'
      ? `output:${target.nodeId}:${target.slot}`
      : `links:${target.linkIds.join()}`
  return { key, value: nameFieldValue(graph, target) }
})

function closeName(): void {
  const canvas = canvasStore.canvas
  if (canvas) closeNameField(canvas)
  else nameFieldStore.close()
}

function submitName(value: string): void {
  const canvas = canvasStore.canvas
  const graph = canvas?.graph
  const target = nameFieldStore.target
  closeName()
  if (canvas && graph && target)
    reportNameTakeover(submitNameField(canvas, graph, target, value))
}

watch(visible, (shown) => {
  if (!shown) nameFieldStore.close()
})

const slotLinkOptions = computed(() => {
  const canvas = canvasStore.canvas
  const graph = canvas?.graph
  const socket =
    linkSelectionStore.selection && graph && getSelectedSocket(graph)
  if (!canvas || !graph || !socket) return []
  return getSlotLinkOptions(canvas, graph, socket, {
    goTo: goToSocketLinkDestination,
  })
})

const linksHidden = computed(() => {
  if (!linkSelectionStore.selection) return false
  const graph = canvasStore.canvas?.graph
  return !!graph && areSelectedLinksHidden(graph)
})

function onInfoClick() {
  if (!openNodeInfo()) return

  useTelemetry()?.trackUiButtonClicked({
    button_id: 'selection_toolbox_node_info_opened',
    element_group: 'selection_toolbox',
  })
}
</script>

<style scoped>
.selection-toolbox {
  transform: translateX(-50%) translateY(calc(-100% - 8px));
}

@keyframes slideUp {
  0% {
    transform: translateX(-50%) translateY(-100%);
    opacity: 0;
  }
  50% {
    transform: translateX(-50%) translateY(calc(-100% - 10px));
    opacity: 0.5;
  }
  100% {
    transform: translateX(-50%) translateY(calc(-100% - 8px));
    opacity: 1;
  }
}

.slide-up-enter-active {
  animation: slideUp 125ms ease-out;
}

.slide-up-leave-active {
  animation: slideUp 25ms ease-out reverse;
}
</style>
