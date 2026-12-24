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
} from '@/prototypes/des1417/bridge'
import { framingFor } from '@/renderer/extensions/agentEdits/agentEditGeometry'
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

import { fakeServer } from './fakeServer'
import { applyEdit } from './graphEdits'
import { ASSISTANT, useOutsideAssistantStore } from './outsideAssistantStore'
import { withChange } from './undoSteps'

const CHAT_ID = 'des-1417-chat'
const PERMISSION_TOAST_ID = 'des-1417-edit-permission'

type Listeners = {
  [K in keyof BridgeEvents]: ((value: BridgeEvents[K]) => void)[]
}
type Snapshot = ComfyWorkflowJSON

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

export function createBridge(): ComfyBridge & { stopEditing(): void } {
  const workflowStore = useWorkflowStore()
  const highlight = useAgentHighlightStore()
  const tabActivity = useWorkflowTabActivityStore()
  const assistant = useOutsideAssistantStore()
  const executionStore = useExecutionStore()
  const errorStore = useExecutionErrorStore()
  const errorOverlay = useErrorOverlayStore()
  const toast = useToast()
  const { openGraphOf } = useFocusNode()

  const listeners: Listeners = { stopEditing: [], activeWorkflow: [] }
  let request: { workflow: ComfyWorkflow; before?: Snapshot } | null = null
  let requests = 0
  let runningWorkflow: ComfyWorkflow | null = null
  let settlePermission: ((allowed: boolean) => void) | null = null

  highlight.openChat(CHAT_ID)

  watch(
    () => workflowStore.activeWorkflow,
    (workflow) => {
      if (!workflow) return
      tabActivity.markSeen(workflow.path)
      for (const listener of listeners.activeWorkflow)
        listener(workflow.filename)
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

  /**
   * Makes an edit as part of the request's single undo step. The person's own
   * edits during a request stay separate steps: they go on top of the
   * assistant's, and each later edit of the assistant is added below them.
   */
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

  /**
   * ComfyUI only clears solved errors in the open tab. This does the same for
   * a tab in the background, whose stored warnings show again when it opens.
   */
  function clearSolvedErrors(
    workflow: ComfyWorkflow,
    graph: LGraph,
    op: EditOp,
  ) {
    if (op.kind === 'addNode' || isActive(workflow)) return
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
    tabActivity.setOutsideClientEditing(workflow.path, ASSISTANT.name, false)
    if (isActive(workflow)) setTimeout(() => skipSeenSummary(workflow), 900)
    else tabActivity.markModified(workflow.path)
  }

  /** Edits the person watched need no "edited 4 nodes" banner afterwards. */
  function skipSeenSummary(workflow: ComfyWorkflow) {
    const rootId = rootIdOf(workflow)
    const view = useApp().canvas.ds.visible_area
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

  /** Runs a workflow that is not the open tab, as the assistant's server would. */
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

  return {
    requestEditPermission(name) {
      if (assistant.canEdit) return Promise.resolve('allowed')
      assistant.permission = 'asking'
      assistant.workflow = name
      return new Promise((resolve) => {
        settlePermission = (allowed) => {
          settlePermission = null
          toast.dismiss(PERMISSION_TOAST_ID as never)
          assistant.permission = allowed ? 'allowed' : 'denied'
          resolve(allowed ? 'allowed' : 'denied')
        }
        toast.info(`${ASSISTANT.name} wants to edit “${name}”`, {
          id: PERMISSION_TOAST_ID as never,
          description:
            'It can change nodes and values. It will ask before running anything.',
          closable: false,
          actions: [
            {
              label: 'Allow',
              variant: 'primary',
              onClick: () => settlePermission?.(true),
            },
            { label: 'Don’t allow', onClick: () => settlePermission?.(false) },
          ],
        })
      })
    },
    allowEditing: () => settlePermission?.(true),

    beginRequest(name) {
      const workflow = find(name)
      const { graph } = workflow ?? {}
      if (!workflow || !graph) return
      if (isActive(workflow)) workflow.changeTracker?.captureCanvasState()
      request = { workflow }
      assistant.workflow = name
      assistant.isWorking = true
      highlight.startTurn(CHAT_ID, String(++requests), {
        rootGraphId: rootIdOf(workflow),
        readNodes: () =>
          new Set(mapUniqueNodes(graph, workflowStore.nodeToNodeLocatorId)),
      })
      tabActivity.setOutsideClientEditing(workflow.path, ASSISTANT.name, true)
    },

    edit(name, ops) {
      const workflow = find(name)
      if (!workflow?.graph || !request) return
      const { graph } = workflow
      const changed: number[] = []
      editInOneStep(workflow, () => {
        for (const op of ops) {
          const id = applyEdit(graph, op)
          if (id !== null) changed.push(id)
        }
      })
      for (const op of ops) clearSolvedErrors(workflow, graph, op)
      useApp().canvas.setDirty(true, true)
      assistant.lastNodeId = changed.at(-1) ?? assistant.lastNodeId
      highlight.recordEdits({
        agent: ASSISTANT,
        chatId: CHAT_ID,
        rootGraphId: rootIdOf(workflow),
        nodes: [...new Set(changed)].map((id) => createNodeLocatorId(null, id)),
        removedNodes: [],
      })
    },
    endRequest,

    async showNode(name, nodeId) {
      const workflow = find(name)
      if (!workflow) return 'workflowMissing'
      if (!isActive(workflow)) await useWorkflowService().openWorkflow(workflow)
      const node = workflow.graph?.getNodeById(toNodeId(nodeId))
      if (!node) return 'nodeDeleted'
      const canvas = await openGraphOf(node)
      if (!canvas) return 'nodeDeleted'
      canvas.selectNode(node)
      const { bounds, ...framing } = framingFor(
        node.boundingRect,
        visibleCanvasViewport(canvas),
      )
      canvas.animateToBounds(bounds, framing)
      return 'shown'
    },

    async run(name) {
      const workflow = find(name)
      if (!workflow) return { outcome: 'refused', errors: 0 }
      runningWorkflow = workflow
      const before = fakeServer.lastJob()?.id
      if (isActive(workflow)) await useApp().queuePrompt(0)
      else await runInBackground(workflow)
      const job = fakeServer.lastJob()
      if (!job || job.id === before)
        return { outcome: 'refused', errors: errorCount(name) }
      return waitForRun(job.id)
    },
    stopRun: () => void api.interrupt(fakeServer.lastJob()?.id ?? null),
    runProgress() {
      const progress = fakeServer.progress()
      const { graph } = runningWorkflow ?? {}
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
    async openWorkflow(name) {
      const workflow = find(name)
      if (workflow) await useWorkflowService().openWorkflow(workflow)
    },
    async setTheme(theme) {
      await useSettingStore().set('Comfy.ColorPalette', theme)
    },
    setSpeed: fakeServer.setSpeed,
    setWaitingForAnswer(waiting) {
      assistant.isWaitingForAnswer = waiting
    },
    setShowWaitingDot(shown) {
      assistant.showsWaitingDot = shown
    },
    on(event, listener) {
      listeners[event].push(listener)
    },
    stopEditing() {
      settlePermission?.(false)
      endRequest()
      assistant.permission = 'unasked'
      for (const listener of listeners.stopEditing) listener(undefined)
    },
  }
}
