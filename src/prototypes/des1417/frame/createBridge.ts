import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeLocatorId,
  parseNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFocusNode } from '@/composables/canvas/useFocusNode'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { overlapBounding } from '@/lib/litegraph/src/measure'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { updatePendingWarnings } from '@/platform/workflow/core/utils/pendingWarnings'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import type {
  BridgeEvents,
  ComfyBridge,
  EditOp,
  RunResult,
  ScenarioSetup,
} from '@/prototypes/des1417/bridge'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { framingFor } from '@/renderer/extensions/agentEdits/agentEditGeometry'
import { useSelectionOperations } from '@/renderer/extensions/graphContextMenu/useSelectionOperations'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useAgentHighlightStore } from '@/stores/agentHighlightStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useWorkflowTabActivityStore } from '@/stores/workflowTabActivityStore'
import {
  getExecutionIdByNode,
  mapUniqueNodes,
} from '@/utils/graphTraversalUtil'
import { isLGraphNode } from '@/utils/litegraphUtil'

import { copyWorkflow } from './copyForAssistant'
import { fakeServer } from './fakeServer'
import { applyEdit } from './graphEdits'
import { newWorkflows } from './newWorkflows'
import { useOutsideAssistantStore } from './outsideAssistantStore'
import { withChange } from './undoSteps'

const CHAT_ID = 'des-1417-chat'
const PREPARE_SPEED = 60

type Listeners = {
  [K in keyof BridgeEvents]: ((value: BridgeEvents[K]) => void)[]
}
type Snapshot = ComfyWorkflowJSON

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

export function createBridge(): ComfyBridge {
  const workflowStore = useWorkflowStore()
  const highlight = useAgentHighlightStore()
  const tabActivity = useWorkflowTabActivityStore()
  const assistants = useOutsideAssistantStore()
  const assistant = assistants.all.claude
  const executionStore = useExecutionStore()
  const errorStore = useExecutionErrorStore()
  const errorOverlay = useErrorOverlayStore()
  const { openGraphOf } = useFocusNode()

  const listeners: Listeners = { editingAllowed: [] }
  let request: { workflow: ComfyWorkflow; before?: Snapshot } | null = null
  let requests = 0

  highlight.openChat(CHAT_ID)

  watch(
    () => workflowStore.activeWorkflow,
    (workflow) => {
      if (workflow) tabActivity.markSeen(workflow.path)
    },
  )

  function find(name: string): ComfyWorkflow | undefined {
    return workflowStore.workflows.find(({ filename }) => filename === name)
  }

  function isActive(workflow: ComfyWorkflow): boolean {
    return workflowStore.activeWorkflow?.path === workflow.path
  }

  function rootIdOf(workflow: ComfyWorkflow) {
    return toRootGraphId(workflow.graph?.id ?? '')
  }

  function editInOneStep(workflow: ComfyWorkflow, edit: () => void) {
    const tracker = workflow.changeTracker
    const { graph } = workflow
    if (!tracker || !graph || !request) return edit()
    if (isActive(workflow)) tracker.captureCanvasState()
    const before = tracker.activeState
    const length = tracker.undoQueue.length
    edit()
    if (isActive(workflow)) {
      tracker.captureCanvasState()
    } else {
      tracker.undoQueue.push(before)
      tracker.redoQueue.length = 0
      tracker.activeState = clone(graph.serialize()) as unknown as Snapshot
      workflow.isModified = true
    }
    if (tracker.undoQueue.length === length) return
    const start = request.before
      ? tracker.undoQueue.indexOf(request.before)
      : -1
    if (start < 0) {
      request.before = tracker.undoQueue.at(-1)
      return
    }
    tracker.undoQueue.splice(length)
    for (let i = start + 1; i < length; i++)
      tracker.undoQueue[i] = withChange(
        tracker.undoQueue[i],
        before,
        tracker.activeState,
      )
  }

  function clearSolvedErrors(
    workflow: ComfyWorkflow,
    graph: LGraph,
    op: EditOp,
  ) {
    if (op.kind === 'addNode' || op.kind === 'removeNode' || isActive(workflow))
      return
    const node = graph.getNodeById(
      toNodeId(op.kind === 'connect' ? op.to : op.nodeId),
    )
    const executionId = node && getExecutionIdByNode(graph, node)
    if (!executionId) return
    if (op.kind === 'connect') {
      errorStore.clearSimpleNodeErrors(graph, executionId, op.input)
      return
    }
    errorStore.clearWidgetRelatedErrors({
      rootGraph: graph,
      executionId,
      errorInputName: op.name,
      widgetName: op.name,
      newValue: op.value,
    })
    updatePendingWarnings(workflow, {
      missingModelCandidates:
        workflow.pendingWarnings?.missingModelCandidates?.filter(
          ({ nodeId, widgetName }) =>
            String(nodeId) !== String(executionId) || widgetName !== op.name,
        ),
    })
  }

  function endRequest() {
    if (!request) return
    const { workflow } = request
    request = null
    assistant.isWorking = false
    highlight.finishTurn(CHAT_ID)
    tabActivity.setOutsideClientEditing(
      workflow.path,
      assistant.agent.name,
      false,
    )
    if (isActive(workflow)) setTimeout(() => skipSeenSummary(workflow), 900)
    else tabActivity.markModified(workflow.path)
  }

  function skipSeenSummary(workflow: ComfyWorkflow) {
    const rootId = rootIdOf(workflow)
    const { canvas } = useApp()
    canvas.ds.computeVisibleArea(canvas.viewport)
    const view = canvas.ds.visible_area
    const isSeen = highlight.runIn(rootId)?.nodes.every((id) => {
      const localId = parseNodeLocatorId(id)?.localNodeId
      const node = localId && workflow.graph?.getNodeById(localId)
      return !node || overlapBounding(node.boundingRect, view)
    })
    if (isActive(workflow) && isSeen) highlight.dismiss(rootId)
  }

  async function waitForRun(jobId: string): Promise<RunResult> {
    for (;;) {
      const job = fakeServer.lastJob()
      if (job?.id !== jobId || job.status === 'cancelled')
        return { outcome: 'stopped' }
      if (job.status === 'completed') {
        const images = Object.values(job.outputs).flatMap(
          (output) => (output as { images: { filename: string }[] }).images,
        )
        const { filename } = images[0] ?? {}
        return {
          outcome: 'finished',
          seconds: Math.max(
            1,
            Math.round(
              ((job.execution_end_time ?? 0) - job.execution_start_time) / 1000,
            ),
          ),
          image: filename && fakeServer.imageFor(`/view?filename=${filename}`),
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
  }

  async function runInBackground(workflow: ComfyWorkflow): Promise<void> {
    if (!workflow.graph) return
    errorStore.clearRunErrors(rootIdOf(workflow))
    const prompt = await useApp().graphToPrompt(workflow.graph)
    const { prompt_id } = await api.queuePrompt(0, prompt, {
      workflowPath: workflow.path,
    })
    if (!prompt_id) return
    executionStore.storeJob({
      id: prompt_id,
      nodes: Object.keys(prompt.output),
      promptOutput: prompt.output,
      workflow,
      mode: 'graph',
    })
  }

  function errorCount(name: string): number {
    const workflow = find(name)
    const errors = workflow && errorStore.nodeErrorsFor(rootIdOf(workflow))
    return Object.values(errors ?? {}).reduce(
      (count, node) => count + node.errors.length,
      0,
    )
  }

  const nodeIn = (name: string, nodeId: number) =>
    find(name)?.graph?.getNodeById(toNodeId(nodeId)) ?? undefined

  async function openWorkflow(name: string) {
    const workflow =
      find(name) ??
      workflowStore.createNewTemporary(`${name}.json`, newWorkflows[name])
    await useWorkflowService().openWorkflow(workflow)
  }

  async function prepare(setup: ScenarioSetup) {
    const blank = workflowStore.activeWorkflow
    const [first] = setup.open
    for (const name of [...setup.open, first]) await openWorkflow(name)
    if (blank)
      await useWorkflowService().closeWorkflow(blank, { warnIfUnsaved: false })
    for (const id of setup.connected ?? ['claude'])
      assistants.all[id].isConnected = true
    assistants.showsNodeButton = !!setup.showsNodeButton
    await fakeServer.setImages(setup.images ?? [])
    if (setup.lastRun) {
      fakeServer.setSpeed(PREPARE_SPEED)
      await useApp().queuePrompt(0)
      const job = fakeServer.lastJob()
      if (setup.lastRun === 'finished' && job) await waitForRun(job.id)
      fakeServer.setSpeed(1)
    }
    fakeServer.setLoadsSlowly(!!setup.loadsSlowly)
  }

  async function clickWhenShown(selector: string, show?: () => void) {
    show?.()
    for (let tries = 0; tries < 40; tries++) {
      const button = document.querySelector<HTMLElement>(selector)
      if (button) return button.click()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  return {
    prepare,
    beginRequest(name) {
      const workflow = find(name)
      const { graph } = workflow ?? {}
      if (!workflow || !graph || assistant.isEditingOff) return false
      if (isActive(workflow)) workflow.changeTracker?.captureCanvasState()
      request = { workflow }
      assistant.workflow = name
      assistant.isWorking = true
      highlight.startTurn(CHAT_ID, String(++requests), {
        rootGraphId: rootIdOf(workflow),
        readNodes: () =>
          new Set(mapUniqueNodes(graph, workflowStore.nodeToNodeLocatorId)),
      })
      tabActivity.setOutsideClientEditing(
        workflow.path,
        assistant.agent.name,
        true,
      )
      return true
    },

    edit(name, ops) {
      const workflow = find(name)
      if (!workflow?.graph || !request) return
      const { graph } = workflow
      const changed: number[] = []
      const removed: number[] = []
      editInOneStep(workflow, () => {
        for (const op of ops) {
          const id = applyEdit(graph, op)
          if (id === null) continue
          if (op.kind === 'removeNode') removed.push(id)
          else changed.push(id)
        }
      })
      for (const op of ops) clearSolvedErrors(workflow, graph, op)
      useApp().canvas.setDirty(true, true)
      assistant.lastNodeId = changed.at(-1) ?? assistant.lastNodeId
      highlight.recordEdits({
        agent: assistant.agent,
        chatId: CHAT_ID,
        rootGraphId: rootIdOf(workflow),
        nodes: [...new Set(changed)].map((id) => createNodeLocatorId(null, id)),
        removedNodes: removed.map((id) => createNodeLocatorId(null, id)),
      })
    },
    endRequest,

    async showNode(name, nodeId, label = 'That node') {
      const workflow = find(name)
      if (!workflow) return
      if (!isActive(workflow)) await useWorkflowService().openWorkflow(workflow)
      const node = workflow.graph?.getNodeById(toNodeId(nodeId))
      if (!node) {
        useToast().info(`${label} is no longer in “${name}”`)
        return
      }
      const canvas = await openGraphOf(node)
      if (!canvas) return
      canvas.selectNode(node)
      const { bounds, ...framing } = framingFor(
        node.boundingRect,
        visibleCanvasViewport(canvas),
      )
      canvas.animateToBounds(bounds, framing)
    },

    async run(name) {
      const workflow = find(name)
      if (!workflow) return { outcome: 'refused', errors: 0 }
      const before = fakeServer.lastJob()?.id
      if (isActive(workflow)) await useApp().queuePrompt(0)
      else await runInBackground(workflow)
      const job = fakeServer.lastJob()
      if (!job || job.id === before)
        return { outcome: 'refused', errors: errorCount(name) }
      return waitForRun(job.id)
    },
    followRun() {
      const job = fakeServer.lastJob()
      return job ? waitForRun(job.id) : Promise.resolve({ outcome: 'stopped' })
    },
    stopRun: () => void api.interrupt(fakeServer.lastJob()?.id ?? null),
    runProgress() {
      const progress = fakeServer.progress()
      const { graph } =
        workflowStore.openWorkflows.find(
          ({ activeState }) =>
            activeState?.id === fakeServer.lastJob()?.workflow_id,
        ) ??
        workflowStore.activeWorkflow ??
        {}
      return (
        progress && {
          ...progress,
          nodeTitle:
            graph?.getNodeById(toNodeId(progress.nodeId))?.getTitle() ??
            progress.nodeType,
        }
      )
    },

    hideErrorNotice(name) {
      const workflow = find(name)
      if (workflow) errorOverlay.dismissErrorOverlay(rootIdOf(workflow))
    },
    errorCount,
    activeWorkflow: () => workflowStore.activeWorkflow?.filename ?? '',
    openWorkflow,
    selectedNodes(name) {
      if (workflowStore.activeWorkflow?.filename !== name) return []
      return useCanvasStore()
        .selectedItems.filter(isLGraphNode)
        .map((node) => ({
          nodeId: Number(node.id),
          title: node.getTitle() ?? node.type,
        }))
    },
    widgetValue(name, nodeId, widgetName) {
      const widget = nodeIn(name, nodeId)?.widgets?.find(
        (candidate) => candidate.name === widgetName,
      )
      const value = widget?.value
      return typeof value === 'string' || typeof value === 'number'
        ? value
        : null
    },
    nodeTitle: (name, nodeId) => nodeIn(name, nodeId)?.getTitle() ?? null,
    undoSteps: (name) => find(name)?.changeTracker?.undoQueue.length ?? 0,
    copiedText: () => assistants.copiedText,
    forgetCopied() {
      assistants.copiedText = null
    },
    nodeButtonTarget: () => assistants.nodeButtonTarget,
    setConnected(ids) {
      for (const each of Object.values(assistants.all))
        each.isConnected = ids.includes(each.id)
    },
    isEditingOff: (id) => assistants.all[id].isEditingOff,
    setWorking(id, name, working) {
      const workflow = find(name)
      if (!workflow) return
      const { agent } = assistants.all[id]
      Object.assign(assistants.all[id], { workflow: name, isWorking: working })
      tabActivity.setOutsideClientEditing(workflow.path, agent.name, working)
      if (!working && !isActive(workflow))
        tabActivity.markModified(workflow.path)
    },

    selectNodes(name, nodeIds) {
      const nodes = nodeIds.flatMap((id) => nodeIn(name, id) ?? [])
      useApp().canvas.selectNodes(nodes)
    },
    editAsPerson(name, ops) {
      const workflow = find(name)
      if (!workflow?.graph) return
      workflow.changeTracker?.captureCanvasState()
      for (const op of ops) applyEdit(workflow.graph, op)
      workflow.changeTracker?.captureCanvasState()
      useApp().canvas.setDirty(true, true)
    },
    undo: async (name) => find(name)?.changeTracker?.undo(),
    startRunAsPerson: () => void useApp().queuePrompt(0),
    async copyForAssistant(source) {
      if (source.kind === 'errors') {
        await clickWhenShown('[data-testid="copy-errors-for-assistant"]', () =>
          usePropertiesPanelStore().openPanel('errors'),
        )
        return
      }
      const workflow = find(source.workflow)
      if (workflow) await copyWorkflow(workflow)
    },
    copyNodes(workflow, nodeIds) {
      useApp().canvas.selectNodes(
        nodeIds.flatMap((id) => nodeIn(workflow, id) ?? []),
      )
      useSelectionOperations().copySelection()
    },
    chooseForNodeButton(target) {
      assistants.nodeButtonTarget = target
    },
    clickNodeButton: () =>
      clickWhenShown('[data-testid="copy-from-node-button"]'),

    async setTheme(theme) {
      await useSettingStore().set('Comfy.ColorPalette', theme)
    },
    setSpeed: fakeServer.setSpeed,
    setWaitingForAnswer(waiting) {
      assistant.isWaitingForAnswer = waiting
    },
    setShowWaitingDot(shown) {
      assistants.showsWaitingDot = shown
    },
    setCursorMotion(motion) {
      highlight.cursorMotion = motion
    },
    on(event, listener) {
      listeners[event].push(listener)
    },
    setEditingAllowed(id, allowed) {
      const isClaude = id === assistant.id
      if (!allowed && isClaude) endRequest()
      assistants.all[id].isEditingOff = !allowed
      if (!isClaude) {
        const { workflow } = assistants.all[id]
        if (!allowed && workflow) this.setWorking(id, workflow, false)
        return
      }
      for (const listener of listeners.editingAllowed) listener(allowed)
    },
  }
}
