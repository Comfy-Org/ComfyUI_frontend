import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import { writeClipboardText } from '@/base/common/clipboard'
import { useToast } from '@/components/ui/toast/toastStore'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { AgentErrorProblem } from '@/platform/workflowErrors/agentErrorContext'
import { isPrototypeFrame } from '@/prototypes/des1417/protoMode'
import { clipboardHtml } from '@/renderer/core/clipboard/clipboardHtml'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

import { useOutsideAssistantStore } from './outsideAssistantStore'

export const COPY_LABEL = 'Copy for assistant'
export const COPY_ICON = 'icon-[lucide--clipboard-copy]'
export const canCopyForAssistant = isPrototypeFrame()

const activeName = () => useWorkflowStore().activeWorkflow?.filename ?? ''

async function copy(text: string) {
  const store = useOutsideAssistantStore()
  store.copiedText = text
  await writeClipboardText(text)
  useToast().success('Copied for your assistant', {
    description: 'Paste it in the chat.',
    duration: 3000,
  })
}

function errorsOf(node: LGraphNode): string[] {
  const rootId = toRootGraphId(node.graph?.rootGraph.id ?? '')
  const id: NodeId = node.id
  const errors = useExecutionErrorStore().nodeErrorsFor(rootId)?.[String(id)]
  return (errors?.errors ?? []).map(
    ({ message, details }) => `  Error: ${message} (${details})`,
  )
}

function describeNode(node: LGraphNode): string {
  const settings = (node.widgets ?? []).map(
    ({ name, value }) => `  ${name}: ${String(value)}`,
  )
  return [
    `${node.getTitle()} (node ${node.id})`,
    ...settings,
    ...errorsOf(node),
  ].join('\n')
}

function describeNodes(nodes: readonly LGraphNode[]): string {
  const what = nodes.length === 1 ? 'Node' : `${nodes.length} nodes`
  return [
    `${what} from “${activeName()}” in ComfyUI`,
    ...nodes.map(describeNode),
  ].join('\n\n')
}

/** Copies nodes with their settings and errors as text. */
export function copyNodes(nodes: readonly LGraphNode[]): Promise<void> {
  return copy(describeNodes(nodes))
}

/** Adds the copied nodes as readable text, next to the nodes themselves. */
export function addReadableNodes(
  data: DataTransfer | null,
  items: Iterable<unknown>,
): void {
  if (!isPrototypeFrame()) return
  const nodes = [...items].filter((item) => item instanceof LGraphNode)
  if (nodes.length === 0) return
  const text = describeNodes(nodes)
  useOutsideAssistantStore().copiedText = text
  data?.setData('text/plain', text)
}

/** Puts a copy made from the menu on the system clipboard, like Ctrl/Cmd+C. */
export function writeMenuCopy(
  serialized: string,
  items: Iterable<unknown>,
): void {
  if (!isPrototypeFrame()) return
  const write = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/html', clipboardHtml(serialized))
    addReadableNodes(event.clipboardData, items)
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('copy', write, { capture: true, once: true })
  document.execCommand('copy')
  window.removeEventListener('copy', write, { capture: true })
  addReadableNodes(null, items)
}

/** Where a copy from the menu can go while an assistant is connected. */
export function menuCopyHint(): string | undefined {
  return isPrototypeFrame() && useOutsideAssistantStore().connected.length > 0
    ? 'Paste it on the canvas or in your assistant’s chat.'
    : undefined
}

/** Copies where the workflow's file is. The file itself stays private. */
export function copyWorkflow(workflow: ComfyWorkflow): Promise<void> {
  return copy(
    `Workflow “${workflow.filename}” in ComfyUI\n~/ComfyUI/user/default/${workflow.path}`,
  )
}

/** Copies errors as text, in the order of ComfyUI's list. */
export function copyErrors(problems: AgentErrorProblem[]): Promise<void> {
  const what = problems.length === 1 ? 'Issue' : `${problems.length} issues`
  return copy(
    [
      `${what} in “${activeName()}” in ComfyUI`,
      problems
        .map(({ nodeId, nodeTitle, nodeType, message }) => {
          const node = nodeTitle ?? nodeType
          const where = node && nodeId ? `${node} (node ${nodeId}): ` : ''
          return `- ${where}${message}`
        })
        .join('\n'),
    ].join('\n\n'),
  )
}
