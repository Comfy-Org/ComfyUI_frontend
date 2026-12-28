import type { ComfyCommand } from '@comfyorg/keybindings/commandStore'
import {
  deleteSelectedLinks,
  hideSelectedLinks,
  showSelectedLinks,
  toggleNodeLinks,
} from '@comfyorg/litegraph/canvas/linkSelection'
import {
  copyToCanvasClipboard,
  pasteFromCanvasClipboard,
} from '@comfyorg/litegraph/clipboard/canvasClipboard'
import {
  LGraphEventMode,
  LGraphGroup,
  LGraphNode,
} from '@comfyorg/litegraph/litegraph'
import { convertOutputsToNamedLinks } from '@comfyorg/litegraph/namedOutputs/namedOutputs'
import { getAllNonIoNodesInSubgraph } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { useMaskEditorStore } from '@comfyorg/mask-editor/maskEditorStore'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  DEFAULT_DARK_THEME_PRESET,
  DEFAULT_LIGHT_THEME_PRESET,
} from '@comfyorg/theme-core/builtInThemePresets'

import { useToast } from '@/components/ui/toast/toastStore'
import { useSelectedLiteGraphItems } from '@/composables/canvas/useSelectedLiteGraphItems'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import {
  cycleLinkVisibilityMode,
  getLinkVisibilityMode,
  setLinkVisibilityMode,
} from '@/composables/graph/linkVisibilityMode'
import { useSubgraphOperations } from '@/composables/graph/useSubgraphOperations'
import { useExternalLink } from '@/composables/useExternalLink'
import { useModelSelectorDialog } from '@/composables/useModelSelectorDialog'
import { convertSetGetNodesToNamedLinks } from '@/core/graph/namedOutputs/setGetMigration'
import { tryToggleWidgetPromotion } from '@/core/graph/subgraph/promotionUtils'
import { t } from '@/i18n'
import { openModelLibraryBrowser } from '@/platform/assets/integration/openModelLibraryBrowser'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
import { useManagerDialog } from '@/platform/customNodes/manager/composables/dialogs/useManagerDialog'
import {
  ManagerUIState,
  useManagerState,
} from '@/platform/customNodes/manager/composables/useManagerState'
import { ManagerTab } from '@/platform/customNodes/manager/types/comfyManagerTypes'
import { isCloud } from '@/platform/distribution/types'
import { resetOnboardingState } from '@/platform/onboarding/onboardingReset'
import { useQueueCommands } from '@/platform/queue/commands/useQueueCommands'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useSettingStore } from '@/platform/settings/settingStore'
import { openSupportForm } from '@/platform/support/openSupportForm'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import {
  useCanvasStore,
  useTitleEditorStore,
} from '@/renderer/core/canvas/canvasStore'
import { renderWorkflowImage } from '@/renderer/core/canvas/workflowImage/renderWorkflowImage'
import { focusStartScreenSearch } from '@/renderer/extensions/newTabStart/startScreenShell'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useDialogService } from '@/services/dialogService'
import { useLitegraphService } from '@/services/litegraphService'
import { useDialogStore } from '@/stores/dialogStore'
import { useHelpCenterStore } from '@/stores/helpCenterStore'
import { useModelStore } from '@/stores/modelStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { createToastId } from '@/types/toastId'
import { ensureWorkflowSuffix, getWorkflowSuffix } from '@/utils/formatUtil'
import {
  PENDING_EXPORT_WAIT_MS,
  hasPendingHumanOps,
} from '@/workbench/extensions/agent/crdt/unsyncedHumanOps'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

const pendingExportToastId = createToastId()
const moveSelectedNodesVersionAdded = '1.22.2'
let onboardingReplayInProgress: Promise<void> | undefined

export function useCoreCommands(): ComfyCommand[] {
  const workflowService = useWorkflowService()
  const workflowStore = useWorkflowStore()
  const settingsDialog = useSettingsDialog()
  const dialogService = useDialogService()
  const { showSignInDialog } = useAuthDialogs()
  const themeStore = useThemeStore()
  const authActions = useAuthActions()
  const toast = useToast()
  const canvasStore = useCanvasStore()
  const modelStore = useModelStore()
  const missingModelStore = useMissingModelStore()
  const telemetry = useTelemetry()
  const { staticUrls, buildDocsUrl } = useExternalLink()
  const settingStore = useSettingStore()
  const { can, canWriteWorkflow, canDuplicateWorkflow } =
    useProjectPermissions()

  const bottomPanelStore = useBottomPanelStore()

  const dialogStore = useDialogStore()
  const maskEditorStore = useMaskEditorStore()

  const { getSelectedNodes, getSelectedNodesShallow, toggleSelectedNodesMode } =
    useSelectedLiteGraphItems()
  const getTracker = () => workflowStore.activeWorkflow?.changeTracker

  const warnIfExportPending = () => {
    const workflow = workflowStore.activeWorkflow
    if (!workflow) return false
    const bindings = useAgentWorkflowTabBindingStore()
    const id = bindings.documentWorkflowIdFor(workflow.path)
    if (
      !id ||
      !hasPendingHumanOps(id) ||
      !bindings.matchesWorkflow(id, workflow)
    ) {
      toast.dismiss(pendingExportToastId)
      return false
    }
    toast.warning(t('workflowService.pendingAgentExport'), {
      id: pendingExportToastId,
      duration: PENDING_EXPORT_WAIT_MS,
    })
    return true
  }

  const moveSelectedNodes = (
    positionUpdater: (pos: Point, gridSize: number) => Point,
  ) => {
    const selectedNodes = getSelectedNodes()
    if (selectedNodes.length === 0) return

    const gridSize = useSettingStore().get('Comfy.SnapToGrid.GridSize')
    selectedNodes.forEach((node) => {
      node.pos = positionUpdater(node.pos, gridSize)
    })
    useApp().canvas.setDirty(true, true)
  }

  const commands: ComfyCommand[] = [
    {
      id: 'Comfy.NewBlankWorkflow',
      icon: 'icon-[lucide--plus]',
      label: 'New Blank Workflow',
      menubarLabel: 'New',
      category: 'essentials' as const,
      function: async () => {
        if (!can('project.workflow', 'write_own')) return
        const previousWorkflowHadNodes = useApp().rootGraph._nodes.length > 0
        const loaded = await workflowService.loadBlankWorkflow({
          initiator: 'user',
        })
        if (typeof loaded === 'object') useNewTabStartStore().offer(loaded)
        telemetry?.trackWorkflowCreated({
          workflow_type: 'blank',
          previous_workflow_had_nodes: previousWorkflowHadNodes,
        })
      },
    },
    {
      id: 'Comfy.NewTabStart.FocusSearch',
      icon: 'icon-[lucide--search]',
      label: 'Focus start screen search',
      function: focusStartScreenSearch,
    },
    {
      id: 'Comfy.OpenWorkflow',
      icon: 'icon-[lucide--folder-open]',
      label: 'Open Workflow',
      menubarLabel: 'Open',
      category: 'essentials' as const,
      function: () => {
        useApp().ui.loadFile()
      },
    },
    {
      id: 'Comfy.LoadDefaultWorkflow',
      icon: 'icon-[lucide--code]',
      label: 'Load Default Workflow',
      function: async () => {
        const previousWorkflowHadNodes = useApp().rootGraph._nodes.length > 0
        await workflowService.loadDefaultWorkflow({ initiator: 'user' })
        telemetry?.trackWorkflowCreated({
          workflow_type: 'default',
          previous_workflow_had_nodes: previousWorkflowHadNodes,
        })
      },
    },
    {
      id: 'Comfy.SaveWorkflow',
      icon: 'icon-[lucide--save]',
      label: 'Save Workflow',
      menubarLabel: 'Save',
      category: 'essentials' as const,
      function: async () => {
        const workflow = useWorkflowStore().activeWorkflow as ComfyWorkflow
        if (!canWriteWorkflow(workflow)) return
        await workflowService.saveWorkflow(workflow)
      },
    },
    {
      id: 'Comfy.PublishSubgraph',
      icon: 'icon-[lucide--save]',
      label: 'Publish Subgraph',
      menubarLabel: 'Publish',
      function: async (metadata?: Record<string, unknown>) => {
        const name = metadata?.name as string | undefined
        await useSubgraphStore().publishSubgraph(name)
      },
    },
    {
      id: 'Comfy.SaveWorkflowAs',
      icon: 'icon-[lucide--save]',
      label: 'Save Workflow As',
      menubarLabel: 'Save As',
      category: 'essentials' as const,
      function: async () => {
        if (!can('project.workflow', 'write_own')) return
        const workflow = useWorkflowStore().activeWorkflow as ComfyWorkflow
        await workflowService.saveWorkflowAs(workflow)
      },
    },
    {
      id: 'Comfy.RenameWorkflow',
      icon: 'icon-[lucide--pencil]',
      label: 'Rename Workflow',
      menubarLabel: 'Rename',
      function: async () => {
        const workflow = workflowStore.activeWorkflow
        if (!workflow || !workflow.isPersisted) return
        if (!canWriteWorkflow(workflow)) return

        const newName = await dialogService.prompt({
          title: t('g.rename'),
          message: t('workflowService.enterFilenamePrompt'),
          defaultValue: workflow.filename,
        })
        if (!newName || newName === workflow.filename) return

        const suffix = getWorkflowSuffix(workflow.suffix)
        const newPath =
          workflow.directory + '/' + ensureWorkflowSuffix(newName, suffix)
        await workflowService.renameWorkflow(workflow, newPath)
      },
    },
    {
      id: 'Comfy.ExportWorkflow',
      icon: 'icon-[lucide--download]',
      label: 'Export Workflow',
      menubarLabel: 'Export',
      category: 'essentials' as const,
      function: async () => {
        if (warnIfExportPending()) return
        await workflowService.exportWorkflow('workflow', 'workflow')
      },
    },
    {
      id: 'Comfy.ExportWorkflowAPI',
      icon: 'icon-[lucide--download]',
      label: 'Export Workflow (API Format)',
      menubarLabel: 'Export (API)',
      function: async () => {
        if (warnIfExportPending()) return
        await workflowService.exportWorkflow('workflow_api', 'output')
      },
    },
    {
      id: 'Comfy.ExportWorkflowImage',
      icon: 'icon-[lucide--image-down]',
      label: 'Export Workflow Image',
      menubarLabel: 'Export (Workflow Image)',
      function: async (metadata?: Record<string, unknown>) => {
        if (metadata?.embedWorkflow !== false && warnIfExportPending()) return
        await workflowService.exportWorkflowImage({
          filename: 'workflow',
          renderImage: () => renderWorkflowImage(useApp().canvas),
          embedWorkflow: metadata?.embedWorkflow !== false,
        })
      },
    },
    {
      id: 'Comfy.Undo',
      icon: 'icon-[lucide--undo-2]',
      label: 'Undo',
      category: 'essentials' as const,
      mutatesGraph: () => !dialogStore.isDialogOpen('global-mask-editor'),
      function: async () => {
        if (dialogStore.isDialogOpen('global-mask-editor')) {
          maskEditorStore.canvasHistory.undo()
          return
        }
        await getTracker()?.undo()
      },
    },
    {
      id: 'Comfy.Redo',
      icon: 'icon-[lucide--rotate-cw]',
      label: 'Redo',
      category: 'essentials' as const,
      mutatesGraph: () => !dialogStore.isDialogOpen('global-mask-editor'),
      function: async () => {
        if (dialogStore.isDialogOpen('global-mask-editor')) {
          maskEditorStore.canvasHistory.redo()
          return
        }
        await getTracker()?.redo()
      },
    },
    {
      id: 'Comfy.ClearWorkflow',
      icon: 'icon-[lucide--trash-2]',
      label: 'Clear Workflow',
      category: 'essentials' as const,
      mutatesGraph: true,
      function: () => {
        const settingStore = useSettingStore()
        if (
          !settingStore.get('Comfy.ConfirmClear') ||
          confirm('Clear workflow?')
        ) {
          const { subgraph } = useApp().canvas
          if (subgraph) {
            const nonIoNodes = getAllNonIoNodesInSubgraph(subgraph)
            nonIoNodes.forEach((node) => subgraph.remove(node))
          } else {
            useApp().clean()
          }
          api.dispatchCustomEvent('graphCleared')
        }
      },
    },
    {
      id: 'Comfy.Canvas.ResetView',
      icon: 'icon-[lucide--expand]',
      label: 'Reset View',
      function: () => {
        useLitegraphService().resetView()
      },
    },
    {
      id: 'Comfy.OpenClipspace',
      icon: 'icon-[lucide--clipboard]',
      label: 'Clipspace',
      function: () => {
        useApp().openClipspace()
      },
    },
    {
      id: 'Comfy.RefreshNodeDefinitions',
      icon: 'icon-[lucide--rotate-cw]',
      label: 'Refresh Node Definitions',
      category: 'essentials' as const,
      function: async () => {
        const [reloaded] = await Promise.all([
          useApp().refreshComboInNodes(),
          modelStore.refresh(),
        ])
        await useAssetsStore().invalidateAll()
        if (!isCloud) {
          await missingModelStore.refreshMissingModels({ reloadDefs: false })
        }
        return reloaded
      },
    },
    {
      id: 'Comfy.BrowseTemplates',
      icon: 'icon-[lucide--folder-open]',
      label: 'Browse Templates',
      function: () => {
        useWorkflowTemplateSelectorDialog().show()
      },
    },
    {
      id: 'Comfy.Canvas.ZoomIn',
      icon: 'icon-[lucide--plus]',
      label: 'Zoom In',
      category: 'view-controls' as const,
      function: () => {
        const ds = useApp().canvas.ds
        ds.changeScale(ds.scale * 1.1, [
          ds.element.width / 2,
          ds.element.height / 2,
        ])
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.Canvas.ZoomOut',
      icon: 'icon-[lucide--minus]',
      label: 'Zoom Out',
      category: 'view-controls' as const,
      function: () => {
        const ds = useApp().canvas.ds
        ds.changeScale(ds.scale / 1.1, [
          ds.element.width / 2,
          ds.element.height / 2,
        ])
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Experimental.ToggleVueNodes',
      label: () =>
        `Experimental: ${
          useSettingStore().get('Comfy.VueNodes.Enabled') ? 'Disable' : 'Enable'
        } Nodes 2.0`,
      function: async () => {
        const settingStore = useSettingStore()
        const current = settingStore.get('Comfy.VueNodes.Enabled')
        await settingStore.set('Comfy.VueNodes.Enabled', !current)
      },
    },
    {
      id: 'Comfy.Canvas.FitView',
      icon: 'icon-[lucide--expand]',
      label: 'Fit view to selected nodes',
      menubarLabel: 'Zoom to fit',
      category: 'view-controls' as const,
      function: () => {
        if (useApp().canvas.empty) {
          toast.error(t('toastMessages.emptyCanvas'))
          return
        }
        useApp().canvas.fitViewToSelectionAnimated({
          viewport: visibleCanvasViewport(useApp().canvas),
        })
      },
    },
    {
      id: 'Comfy.Canvas.ToggleLock',
      icon: 'icon-[lucide--lock]',
      label: 'Canvas Toggle Lock',
      category: 'view-controls' as const,
      function: () => {
        useApp().canvas.read_only = !useApp().canvas.read_only
      },
    },
    {
      id: 'Comfy.Canvas.Lock',
      icon: 'icon-[lucide--lock]',
      label: 'Lock Canvas',
      category: 'view-controls' as const,
      function: () => {
        useApp().canvas.read_only = true
      },
    },
    {
      id: 'Comfy.Canvas.Unlock',
      icon: 'icon-[lucide--lock-open]',
      label: 'Unlock Canvas',
      function: () => {
        useApp().canvas.read_only = false
      },
    },
    {
      id: 'Comfy.Canvas.ToggleLinkVisibility',
      icon: 'icon-[lucide--eye]',
      label: 'Canvas Toggle Link Visibility',
      menubarLabel: 'Node Links',
      versionAdded: '1.3.6',
      function: () =>
        setLinkVisibilityMode(
          getLinkVisibilityMode() === 'hideAll' ? 'hideHidden' : 'hideAll',
        ),
      active: () => getLinkVisibilityMode() !== 'hideAll',
    },
    {
      id: 'Comfy.Canvas.CycleLinkVisibility',
      icon: 'icon-[lucide--route]',
      label: 'Canvas Cycle Link Visibility',
      versionAdded: '1.62.0',
      function: cycleLinkVisibilityMode,
    },
    {
      id: 'Comfy.Canvas.ToggleMinimap',
      icon: 'icon-[lucide--map]',
      label: 'Canvas Toggle Minimap',
      menubarLabel: 'Minimap',
      versionAdded: '1.24.1',
      function: async () => {
        const settingStore = useSettingStore()
        await settingStore.set(
          'Comfy.Minimap.Visible',
          !settingStore.get('Comfy.Minimap.Visible'),
        )
      },
      active: () => useSettingStore().get('Comfy.Minimap.Visible'),
    },
    {
      id: 'Comfy.ShowSettingsDialog',
      icon: 'icon-[lucide--settings]',
      label: 'Show Settings Dialog',
      versionAdded: '1.3.7',
      category: 'view-controls' as const,
      function: () => {
        settingsDialog.show()
      },
    },
    {
      id: 'Comfy.Graph.GroupSelectedNodes',
      icon: 'icon-[lucide--network]',
      label: 'Group Selected Nodes',
      versionAdded: '1.3.7',
      category: 'essentials' as const,
      mutatesGraph: true,
      function: () => {
        const { canvas } = useApp()
        if (!canvas.selectedItems.size) {
          toast.error(t('toastMessages.nothingToGroup'), {
            description: t('toastMessages.pleaseSelectNodesToGroup'),
          })
          return
        }
        const group = new LGraphGroup()
        const padding = useSettingStore().get(
          'Comfy.GroupSelectedNodes.Padding',
        )
        group.resizeTo(canvas.selectedItems, padding)
        canvas.graph?.add(group)

        group.recomputeInsideNodes()

        useTitleEditorStore().titleEditorTarget = group
      },
    },
    {
      id: 'Workspace.NextOpenedWorkflow',
      icon: 'icon-[lucide--skip-forward]',
      label: 'Next Opened Workflow',
      versionAdded: '1.3.9',
      function: async () => {
        await workflowService.loadNextOpenedWorkflow({ initiator: 'user' })
      },
    },
    {
      id: 'Workspace.PreviousOpenedWorkflow',
      icon: 'icon-[lucide--skip-back]',
      label: 'Previous Opened Workflow',
      versionAdded: '1.3.9',
      function: async () => {
        await workflowService.loadPreviousOpenedWorkflow({ initiator: 'user' })
      },
    },
    {
      id: 'Comfy.Canvas.ToggleSelectedNodes.Mute',
      icon: 'icon-[lucide--volume-x]',
      label: 'Mute/Unmute Selected Nodes',
      versionAdded: '1.3.11',
      category: 'essentials' as const,
      mutatesGraph: true,
      function: () => {
        toggleSelectedNodesMode(LGraphEventMode.NEVER)
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.Canvas.ToggleSelectedNodes.Bypass',
      icon: 'icon-[lucide--shield]',
      label: 'Bypass/Unbypass Selected Nodes',
      versionAdded: '1.3.11',
      category: 'essentials' as const,
      mutatesGraph: true,
      function: () => {
        toggleSelectedNodesMode(LGraphEventMode.BYPASS)
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.Canvas.ToggleSelectedNodes.Links',
      icon: 'icon-[lucide--eye-off]',
      label: 'Hide/Show Links on Selected Nodes',
      versionAdded: '1.61.0',
      mutatesGraph: true,
      function: () => {
        toggleNodeLinks(useApp().canvas, getSelectedNodesShallow())
      },
    },
    {
      id: 'Comfy.Canvas.SelectedNodes.ConvertOutputsToNamedLinks',
      icon: 'icon-[lucide--tag]',
      label: 'Convert Outputs of Selected Nodes to Named Links',
      versionAdded: '1.62.0',
      mutatesGraph: true,
      function: () => {
        const { canvas } = useApp()
        if (canvas.graph)
          convertOutputsToNamedLinks(
            canvas,
            canvas.graph,
            getSelectedNodesShallow(),
          )
      },
    },
    {
      id: 'Comfy.Canvas.ConvertSetGetNodesToNamedLinks',
      icon: 'icon-[lucide--tag]',
      label: 'Convert Set/Get Nodes to Named Links',
      versionAdded: '1.62.0',
      mutatesGraph: true,
      function: () => {
        const { canvas } = useApp()
        if (!canvas.graph || canvas.state.readOnly) return
        convertSetGetNodesToNamedLinks(canvas, canvas.graph.rootGraph)
      },
    },
    {
      id: 'Comfy.Canvas.ToggleSelectedNodes.Pin',
      icon: 'icon-[lucide--pin]',
      label: 'Pin/Unpin Selected Nodes',
      versionAdded: '1.3.11',
      category: 'essentials' as const,
      mutatesGraph: true,
      function: () => {
        getSelectedNodes().forEach((node) => {
          node.pin(!node.pinned)
        })
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.Canvas.ToggleSelected.Pin',
      icon: 'icon-[lucide--pin]',
      label: 'Pin/Unpin Selected Items',
      versionAdded: '1.3.33',
      mutatesGraph: true,
      function: () => {
        for (const item of useApp().canvas.selectedItems) {
          if (item instanceof LGraphNode || item instanceof LGraphGroup) {
            item.pin(!item.pinned)
          }
        }
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.Canvas.Resize',
      icon: 'icon-[lucide--minus]',
      label: 'Resize Selected Nodes',
      versionAdded: '',
      mutatesGraph: true,
      function: () => {
        getSelectedNodes().forEach((node) => {
          const optimalSize = node.computeSize()
          node.setSize([optimalSize[0], optimalSize[1]])
        })
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.Canvas.ToggleSelectedNodes.Collapse',
      icon: 'icon-[lucide--minus]',
      label: 'Collapse/Expand Selected Nodes',
      versionAdded: '1.3.11',
      mutatesGraph: true,
      function: () => {
        getSelectedNodes().forEach((node) => {
          node.collapse()
        })
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.ToggleTheme',
      icon: 'icon-[lucide--moon]',
      label: 'Toggle Theme (Dark/Light)',
      versionAdded: '1.3.12',
      function: (() => {
        let previousDarkTheme: string = DEFAULT_DARK_THEME_PRESET.id
        let previousLightTheme: string = DEFAULT_LIGHT_THEME_PRESET.id

        return async () => {
          const settingStore = useSettingStore()
          const theme = themeStore.activeTheme
          if (theme.colorScheme === 'light') {
            previousLightTheme = theme.id
            await settingStore.set('Comfy.ColorPalette', previousDarkTheme)
          } else {
            previousDarkTheme = theme.id
            await settingStore.set('Comfy.ColorPalette', previousLightTheme)
          }
        }
      })(),
    },
    {
      id: 'Workspace.ToggleBottomPanel',
      icon: 'icon-[lucide--list]',
      label: 'Toggle Bottom Panel',
      menubarLabel: 'Bottom Panel',
      versionAdded: '1.3.22',
      category: 'view-controls' as const,
      function: () => {
        bottomPanelStore.toggleBottomPanel()
      },
      active: () => bottomPanelStore.bottomPanelVisible,
    },
    {
      id: 'Workspace.ToggleFocusMode',
      icon: 'icon-[lucide--eye]',
      label: 'Toggle Focus Mode',
      menubarLabel: 'Focus Mode',
      versionAdded: '1.3.27',
      category: 'view-controls' as const,
      function: () => {
        useWorkspaceStore().toggleFocusMode()
      },
      active: () => useWorkspaceStore().focusMode,
    },
    {
      id: 'Comfy.Graph.FitGroupToContents',
      icon: 'icon-[lucide--expand]',
      label: 'Fit Group To Contents',
      versionAdded: '1.4.9',
      mutatesGraph: true,
      function: () => {
        for (const group of useApp().canvas.selectedItems) {
          if (group instanceof LGraphGroup) {
            group.recomputeInsideNodes()
            const padding = useSettingStore().get(
              'Comfy.GroupSelectedNodes.Padding',
            )
            group.resizeTo(group.children, padding)
            useApp().canvas.setDirty(false, true)
          }
        }
      },
    },
    {
      id: 'Comfy.Help.OpenComfyUIIssues',
      icon: 'icon-[lucide--github]',
      label: 'Open ComfyUI Issues',
      menubarLabel: 'ComfyUI Issues',
      versionAdded: '1.5.5',
      function: () => {
        telemetry?.trackHelpResourceClicked({
          resource_type: 'github',
          is_external: true,
          source: 'menu',
        })
        window.open(staticUrls.githubIssues, '_blank')
      },
    },
    {
      id: 'Comfy.Help.OpenComfyUIDocs',
      icon: 'icon-[lucide--info]',
      label: 'Open ComfyUI Docs',
      menubarLabel: 'ComfyUI Docs',
      versionAdded: '1.5.5',
      function: () => {
        telemetry?.trackHelpResourceClicked({
          resource_type: 'docs',
          is_external: true,
          source: 'menu',
        })
        window.open(
          buildDocsUrl('/', { campaign: 'help_menu', includeLocale: true }),
          '_blank',
        )
      },
    },
    {
      id: 'Comfy.Help.OpenComfyOrgDiscord',
      icon: 'pi pi-discord',
      label: 'Open Comfy-Org Discord',
      menubarLabel: 'Comfy-Org Discord',
      versionAdded: '1.5.5',
      function: () => {
        telemetry?.trackHelpResourceClicked({
          resource_type: 'discord',
          is_external: true,
          source: 'menu',
        })
        window.open(staticUrls.discord, '_blank')
      },
    },
    {
      id: 'Workspace.SearchBox.Toggle',
      icon: 'icon-[lucide--search]',
      label: 'Toggle Search Box',
      versionAdded: '1.5.7',
      function: () => {
        useSearchBoxStore().toggleVisible()
      },
    },
    {
      id: 'Comfy.Help.AboutComfyUI',
      icon: 'icon-[lucide--info]',
      label: 'Open About ComfyUI',
      menubarLabel: 'About ComfyUI',
      versionAdded: '1.6.4',
      function: () => {
        settingsDialog.showAbout()
      },
    },
    {
      id: 'Comfy.DuplicateWorkflow',
      icon: 'icon-[lucide--copy]',
      label: 'Duplicate Current Workflow',
      versionAdded: '1.6.15',
      function: async () => {
        const workflow = workflowStore.activeWorkflow
        if (!workflow || !canDuplicateWorkflow(workflow)) return
        await workflowService.duplicateWorkflow(workflow, {
          initiator: 'user',
        })
      },
    },
    {
      id: 'Workspace.CloseWorkflow',
      icon: 'icon-[lucide--x]',
      label: 'Close Current Workflow',
      versionAdded: '1.7.3',
      function: async () => {
        if (workflowStore.activeWorkflow)
          await workflowService.closeWorkflows([workflowStore.activeWorkflow], {
            warnIfUnsaved: true,
            initiator: 'user',
          })
      },
    },
    {
      id: 'Comfy.ContactSupport',
      icon: 'pi pi-question',
      label: 'Contact Support',
      versionAdded: '1.17.8',
      function: () => {
        openSupportForm('question')
      },
    },
    {
      id: 'Comfy.Onboarding.Replay',
      icon: 'icon-[lucide--rotate-cw]',
      label: 'Replay Onboarding',
      versionAdded: '1.55.10',
      function: async () => {
        if (!settingStore.get('Comfy.DevMode')) return
        const replay = (onboardingReplayInProgress ??= (async () => {
          const confirmed = await dialogService.confirm({
            title: t('onboardingReplay.confirmTitle'),
            message: t('onboardingReplay.confirmMessage'),
            type: 'default',
          })
          if (!confirmed) return

          const result = await resetOnboardingState()
          if (result.status === 'failed') {
            toast.error(t('onboardingReplay.failedSummary'), {
              description: t('onboardingReplay.failedDetail'),
              duration: 5000,
            })
            reportError(result.cause, {
              surface: 'platform',
              errorType: 'error_resetting_onboarding_state',
            })
            return
          }

          if (isCloud) {
            globalThis.location.assign(import.meta.env.BASE_URL || '/')
          } else {
            globalThis.location.reload()
          }
        })())
        try {
          await replay
        } finally {
          if (onboardingReplayInProgress === replay) {
            onboardingReplayInProgress = undefined
          }
        }
      },
    },
    {
      id: 'Comfy.Help.OpenComfyUIForum',
      icon: 'icon-[lucide--messages-square]',
      label: 'Open ComfyUI Forum',
      menubarLabel: 'ComfyUI Forum',
      versionAdded: '1.8.2',
      function: () => {
        telemetry?.trackHelpResourceClicked({
          resource_type: 'help_feedback',
          is_external: true,
          source: 'menu',
        })
        window.open(staticUrls.forum, '_blank')
      },
    },
    {
      id: 'Comfy.Canvas.CopySelected',
      icon: 'icon-[lucide--copy]',
      label: 'Copy',
      function: () => {
        if (useApp().canvas.selectedItems.size) {
          if (!copyToCanvasClipboard(useApp().canvas).stored) {
            toast.error(t('g.error'), {
              description: t('clipboard.errorMessage'),
            })
          }
        }
      },
    },
    {
      id: 'Comfy.Canvas.PasteFromClipboard',
      icon: 'icon-[lucide--clipboard-paste]',
      label: 'Paste',
      mutatesGraph: true,
      function: () => {
        pasteFromCanvasClipboard(useApp().canvas)
      },
    },
    {
      id: 'Comfy.Canvas.PasteFromClipboardWithConnect',
      icon: 'icon-[lucide--clipboard-paste]',
      label: () => t('menuLabels.Paste with Connect'),
      mutatesGraph: true,
      function: () => {
        pasteFromCanvasClipboard(useApp().canvas, { connectInputs: true })
      },
    },
    {
      id: 'Comfy.Canvas.SelectAll',
      icon: 'icon-[lucide--lasso-select]',
      label: 'Select All',
      function: () => {
        useApp().canvas.selectItems()
      },
    },
    {
      id: 'Comfy.Canvas.HideSelectedLinks',
      icon: 'icon-[lucide--eye-off]',
      label: 'Hide Selected Links',
      versionAdded: '1.58.0',
      mutatesGraph: true,
      function: () => {
        hideSelectedLinks(useApp().canvas)
      },
    },
    {
      id: 'Comfy.Canvas.ShowSelectedLinks',
      icon: 'icon-[lucide--eye]',
      label: 'Show Selected Links',
      versionAdded: '1.58.0',
      mutatesGraph: true,
      function: () => {
        showSelectedLinks(useApp().canvas)
      },
    },
    {
      id: 'Comfy.Canvas.DeleteSelectedLinks',
      icon: 'icon-[lucide--trash-2]',
      label: 'Delete Selected Links',
      versionAdded: '1.58.0',
      mutatesGraph: true,
      function: () => {
        deleteSelectedLinks(useApp().canvas)
      },
    },
    {
      id: 'Comfy.Canvas.DeleteSelectedItems',
      icon: 'icon-[lucide--trash-2]',
      label: 'Delete Selected Items',
      versionAdded: '1.10.5',
      mutatesGraph: true,
      function: () => {
        if (useApp().canvas.selectedItems.size === 0) {
          if (deleteSelectedLinks(useApp().canvas)) return
          useApp().canvas.canvas.dispatchEvent(
            new CustomEvent('litegraph:no-items-selected', { bubbles: true }),
          )
          return
        }
        useApp().canvas.deleteSelected()
        useApp().canvas.setDirty(true, true)
      },
    },
    {
      id: 'Comfy.Manager.CustomNodesManager.ShowCustomNodesMenu',
      icon: 'icon-[lucide--puzzle]',
      label: 'Custom Nodes Manager',
      versionAdded: '1.12.10',
      function: async () => {
        await useManagerDialog().openManager({
          showToastOnLegacyError: true,
        })
      },
    },
    {
      id: 'Comfy.Manager.ShowUpdateAvailablePacks',
      icon: 'icon-[lucide--refresh-cw]',
      label: 'Check for Custom Node Updates',
      versionAdded: '1.17.0',
      function: async () => {
        const state = useManagerState().managerUIState.value

        if (state === ManagerUIState.DISABLED) {
          toast.error(t('g.error'), {
            description: t('manager.notAvailable'),
          })
          return
        }

        await useManagerDialog().openManager({
          initialTab: ManagerTab.UpdateAvailable,
          showToastOnLegacyError: false,
        })
      },
    },
    {
      id: 'Comfy.Manager.ShowMissingPacks',
      icon: 'icon-[lucide--circle-alert]',
      label: 'Install Missing Custom Nodes',
      versionAdded: '1.17.0',
      function: async () => {
        await useManagerDialog().openManager({
          initialTab: ManagerTab.Missing,
          showToastOnLegacyError: false,
        })
      },
    },
    {
      id: 'Comfy.User.OpenSignInDialog',
      icon: 'icon-[lucide--user]',
      label: 'Open Sign In Dialog',
      versionAdded: '1.17.6',
      function: async () => {
        await showSignInDialog()
      },
    },
    {
      id: 'Comfy.User.SignOut',
      icon: 'icon-[lucide--log-out]',
      label: 'Sign Out',
      versionAdded: '1.18.1',
      function: async () => {
        await authActions.logout()
      },
    },
    {
      id: 'Comfy.Canvas.MoveSelectedNodes.Up',
      icon: 'icon-[lucide--arrow-up]',
      label: 'Move Selected Nodes Up',
      versionAdded: moveSelectedNodesVersionAdded,
      mutatesGraph: true,
      function: () =>
        moveSelectedNodes(([x, y], gridSize) => [x, y - gridSize]),
    },
    {
      id: 'Comfy.Canvas.MoveSelectedNodes.Down',
      icon: 'icon-[lucide--arrow-down]',
      label: 'Move Selected Nodes Down',
      versionAdded: moveSelectedNodesVersionAdded,
      mutatesGraph: true,
      function: () =>
        moveSelectedNodes(([x, y], gridSize) => [x, y + gridSize]),
    },
    {
      id: 'Comfy.Canvas.MoveSelectedNodes.Left',
      icon: 'icon-[lucide--arrow-left]',
      label: 'Move Selected Nodes Left',
      versionAdded: moveSelectedNodesVersionAdded,
      mutatesGraph: true,
      function: () =>
        moveSelectedNodes(([x, y], gridSize) => [x - gridSize, y]),
    },
    {
      id: 'Comfy.Canvas.MoveSelectedNodes.Right',
      icon: 'icon-[lucide--arrow-right]',
      label: 'Move Selected Nodes Right',
      versionAdded: moveSelectedNodesVersionAdded,
      mutatesGraph: true,
      function: () =>
        moveSelectedNodes(([x, y], gridSize) => [x + gridSize, y]),
    },
    {
      id: 'Comfy.Graph.ConvertToSubgraph',
      icon: 'icon-[lucide--shrink]',
      label: 'Convert Selection to Subgraph',
      versionAdded: '1.20.1',
      category: 'essentials' as const,
      mutatesGraph: true,
      function: () => {
        const canvas = canvasStore.getCanvas()
        const graph = canvas.subgraph ?? canvas.graph
        if (!graph) throw new TypeError('Canvas has no graph or subgraph set.')

        const res = graph.convertToSubgraph(canvas.selectedItems)
        const { node } = res
        canvas.select(node)
      },
    },
    {
      id: 'Comfy.Graph.UnpackSubgraph',
      icon: 'icon-[lucide--expand]',
      label: 'Unpack the selected Subgraph',
      versionAdded: '1.26.3',
      mutatesGraph: true,
      function: () => {
        const { unpackSubgraph } = useSubgraphOperations()
        unpackSubgraph()
      },
    },
    {
      id: 'Comfy.Graph.EditSubgraphWidgets',
      label: 'Edit Subgraph Widgets',
      icon: 'icon-[lucide--settings-2]',
      versionAdded: '1.28.5',
      function: () => {
        usePropertiesPanelStore().openPanel('subgraph')
      },
    },
    {
      id: 'Comfy.Graph.ToggleWidgetPromotion',
      icon: 'icon-[lucide--arrow-left-right]',
      label: 'Toggle promotion of hovered widget',
      versionAdded: '1.30.1',
      mutatesGraph: true,
      function: () => {
        tryToggleWidgetPromotion()
      },
    },
    {
      id: 'Comfy.OpenManagerDialog',
      icon: 'mdi mdi-puzzle-outline',
      label: 'Manager',
      function: async () => {
        await useManagerDialog().openManager({
          initialTab: ManagerTab.All,
          showToastOnLegacyError: false,
        })
      },
    },
    {
      id: 'Comfy.ToggleHelpCenter',
      icon: 'icon-[lucide--circle-question-mark]',
      label: 'Help Center',
      function: () => {
        useHelpCenterStore().toggle()
      },
      active: () => useHelpCenterStore().isVisible,
    },
    {
      id: 'Comfy.ToggleCanvasInfo',
      icon: 'icon-[lucide--info]',
      label: 'Canvas Performance',
      function: async () => {
        const settingStore = useSettingStore()
        const currentValue = settingStore.get('Comfy.Graph.CanvasInfo')
        await settingStore.set('Comfy.Graph.CanvasInfo', !currentValue)
      },
      active: () => useSettingStore().get('Comfy.Graph.CanvasInfo'),
    },
    {
      id: 'Workspace.ToggleBottomPanel.Shortcuts',
      icon: 'icon-[lucide--key]',
      label: 'Show Keybindings Dialog',
      versionAdded: '1.24.1',
      category: 'view-controls' as const,
      function: () => {
        bottomPanelStore.togglePanel('shortcuts')
      },
    },
    {
      id: 'Comfy.Graph.ExitSubgraph',
      icon: 'icon-[lucide--arrow-up]',
      label: 'Exit Subgraph',
      versionAdded: '1.20.1',
      function: () => {
        const canvas = useCanvasStore().getCanvas()
        const navigationStore = useSubgraphNavigationStore()
        if (!canvas.graph) return

        canvas.setGraph(
          navigationStore.navigationStack.at(-2) ?? canvas.graph.rootGraph,
        )
      },
    },
    {
      id: 'Comfy.Subgraph.SetDescription',
      icon: 'icon-[lucide--pencil]',
      label: 'Set Subgraph Description',
      versionAdded: '1.39.7',
      mutatesGraph: true,
      function: async (metadata?: Record<string, unknown>) => {
        const canvas = canvasStore.getCanvas()
        const subgraph = canvas.subgraph
        if (!subgraph) return

        const extra = subgraph.extra as Record<string, unknown>
        const currentDescription = extra.BlueprintDescription as string

        let description: string | null | undefined
        const rawDescription = metadata?.description
        if (rawDescription != null) {
          description =
            typeof rawDescription === 'string'
              ? rawDescription
              : String(rawDescription)
        }
        description ??= await dialogService.prompt({
          title: t('g.description'),
          message: t('subgraphStore.enterDescription'),
          defaultValue: currentDescription,
        })
        if (description === null) return

        extra.BlueprintDescription = description.trim() || undefined
        workflowStore.activeWorkflow?.changeTracker.captureCanvasState()
      },
    },
    {
      id: 'Comfy.Subgraph.SetSearchAliases',
      icon: 'icon-[lucide--search]',
      label: 'Set Subgraph Search Aliases',
      versionAdded: '1.39.7',
      mutatesGraph: true,
      function: async (metadata?: Record<string, unknown>) => {
        const canvas = canvasStore.getCanvas()
        const subgraph = canvas.subgraph
        if (!subgraph) return

        const parseAliases = (value: unknown): string[] =>
          (Array.isArray(value) ? value.map(String) : String(value).split(','))
            .map((s) => s.trim())
            .filter(Boolean)

        const extra = subgraph.extra as Record<string, unknown>

        let aliases: string[]
        const rawAliases = metadata?.aliases
        if (rawAliases == null) {
          const input = await dialogService.prompt({
            title: t('subgraphStore.searchAliases'),
            message: t('subgraphStore.enterSearchAliases'),
            defaultValue: parseAliases(extra.BlueprintSearchAliases ?? '').join(
              ', ',
            ),
          })
          if (input === null) return
          aliases = parseAliases(input)
        } else {
          aliases = parseAliases(rawAliases)
        }

        extra.BlueprintSearchAliases = aliases.length > 0 ? aliases : undefined
        workflowStore.activeWorkflow?.changeTracker.captureCanvasState()
      },
    },
    {
      id: 'Comfy.Dev.ShowModelSelector',
      icon: 'icon-[lucide--box]',
      label: 'Show Model Selector (Dev)',
      versionAdded: '1.26.2',
      category: 'view-controls' as const,
      function: () => {
        const modelSelectorDialog = useModelSelectorDialog()
        modelSelectorDialog.show()
      },
    },
    {
      id: 'Comfy.Manager.CustomNodesManager.ShowLegacyCustomNodesMenu',
      icon: 'icon-[lucide--menu]',
      label: 'Custom Nodes (Legacy)',
      versionAdded: '1.16.4',
      function: async () => {
        await useManagerDialog().openManager({
          legacyCommand: 'Comfy.Manager.CustomNodesManager.ToggleVisibility',
          showToastOnLegacyError: true,
          isLegacyOnly: true,
        })
      },
    },
    {
      id: 'Comfy.Manager.ShowLegacyManagerMenu',
      icon: 'mdi mdi-puzzle',
      label: 'Manager Menu (Legacy)',
      versionAdded: '1.16.4',
      function: async () => {
        await useManagerDialog().openManager({
          showToastOnLegacyError: true,
          isLegacyOnly: true,
        })
      },
    },
    {
      id: 'Comfy.Memory.UnloadModels',
      icon: 'mdi mdi-vacuum-outline',
      label: 'Unload Models',
      versionAdded: '1.16.4',
      function: async () => {
        if (!useSettingStore().get('Comfy.Memory.AllowManualUnload')) {
          toast.error(t('g.error'), {
            description: t('g.commandProhibited', {
              command: 'Comfy.Memory.UnloadModels',
            }),
          })
          return
        }
        await api.freeMemory({ freeExecutionCache: false })
      },
    },
    {
      id: 'Comfy.Memory.UnloadModelsAndExecutionCache',
      icon: 'mdi mdi-vacuum-outline',
      label: 'Unload Models and Execution Cache',
      versionAdded: '1.16.4',
      function: async () => {
        if (!useSettingStore().get('Comfy.Memory.AllowManualUnload')) {
          toast.error(t('g.error'), {
            description: t('g.commandProhibited', {
              command: 'Comfy.Memory.UnloadModelsAndExecutionCache',
            }),
          })
          return
        }
        await api.freeMemory({ freeExecutionCache: true })
      },
    },
    {
      id: 'Comfy.BrowseModelAssets',
      icon: 'icon-[lucide--folder-open]',
      label: 'Experimental: Browse Model Assets',
      versionAdded: '1.28.3',
      function: async () => {
        await openModelLibraryBrowser()
      },
    },
    {
      id: 'Comfy.ToggleLinear',
      icon: 'icon-[lucide--database]',
      label: 'Toggle App Mode',
      function: (metadata?: Record<string, unknown>) => {
        const source =
          typeof metadata?.source === 'string' ? metadata.source : 'keybind'
        const newMode = !canvasStore.linearMode
        if (newMode) useTelemetry()?.trackEnterLinear({ source })
        canvasStore.linearMode = newMode
      },
    },
  ]

  return commands
    .concat(useQueueCommands(() => canvasStore.isPickingNodes))
    .map((command) => ({ ...command, source: 'System' }))
}
