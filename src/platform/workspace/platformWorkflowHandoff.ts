import { createUuidv4 } from '@comfyorg/graph-model/uuid'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isEqual, isPlainObject } from 'es-toolkit'

import { getComfyPlatformBaseUrl } from '@/config/comfyApi'
import { handsPopupsToSystemBrowser } from '@/platform/distribution/desktopBrowser'
import { handoffFileName } from '@/platform/workflow/deploy/utils/agentHandoff'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { platformSurfaceLink } from '@/platform/workspace/utils/platformLink'
import type { PlatformLinkSurface } from '@/platform/workspace/utils/platformLink'

const HANDOFF_READY = 'comfy-build-handoff:ready'
const HANDOFF_WORKFLOW = 'comfy-build-handoff:workflow'
const WIZARD_CLOSED_POLL_MS = 1000
const LONGEST_NAMED_STRING_KEPT = 1024
const NOTE_NODE_TYPES = new Set(['Note', 'MarkdownNote'])

interface HandedWorkflow {
  filename: string
  workflow: unknown
}

interface WorkflowHandoff extends HandedWorkflow {
  nonce: string
  wizard: Window
  platformOrigin: string
}

function workflowHandoffUrl(
  nonce: string,
  surface: PlatformLinkSurface,
  correlationId?: string,
): string {
  return platformSurfaceLink(
    `/profile/builds/new?step=import&handoff=${encodeURIComponent(nonce)}`,
    surface,
    correlationId,
  )
}

function asksFor(data: unknown, nonce: string): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === HANDOFF_READY &&
    'nonce' in data &&
    data.nonce === nonce
  )
}

/** Answers every ready message `wizard` sends from Platform under the nonce, until it closes or the returned stop runs. */
export function answerWorkflowHandoff({
  nonce,
  wizard,
  platformOrigin,
  filename,
  workflow,
}: WorkflowHandoff): () => void {
  function onMessage(event: MessageEvent) {
    if (event.source !== wizard) return
    if (event.origin !== platformOrigin) return
    if (!asksFor(event.data, nonce)) return
    wizard.postMessage(
      { type: HANDOFF_WORKFLOW, nonce, filename, workflow },
      platformOrigin,
    )
  }
  function stop() {
    clearInterval(closedPoll)
    window.removeEventListener('message', onMessage)
  }
  const closedPoll = setInterval(() => {
    if (wizard.closed) stop()
  }, WIZARD_CLOSED_POLL_MS)
  window.addEventListener('message', onMessage)
  return stop
}

function holdsLongString(value: unknown): boolean {
  if (typeof value === 'string') return value.length > LONGEST_NAMED_STRING_KEPT
  if (Array.isArray(value)) return value.some(holdsLongString)
  if (isPlainObject(value)) return Object.values(value).some(holdsLongString)
  return false
}

function noteRepeatsItsLongText(node: Record<string, unknown>): boolean {
  const named = node.widgets_values_named
  const positional = node.widgets_values
  if (typeof node.type !== 'string' || !NOTE_NODE_TYPES.has(node.type))
    return false
  if (!isPlainObject(named) || !Array.isArray(positional)) return false
  const namedValues = Object.values(named)
  return (
    namedValues.length === 1 &&
    positional.length === 1 &&
    holdsLongString(namedValues[0]) &&
    isEqual(namedValues[0], positional[0])
  )
}

function dropLongNamedCopies(nodes: unknown): void {
  if (!Array.isArray(nodes)) return
  for (const node of nodes)
    if (isPlainObject(node) && noteRepeatsItsLongText(node))
      delete node.widgets_values_named
}

function withoutLongNamedCopies(graph: unknown): unknown {
  if (!isPlainObject(graph)) return graph
  dropLongNamedCopies(graph.nodes)
  const subgraphs = isPlainObject(graph.definitions)
    ? graph.definitions.subgraphs
    : undefined
  if (Array.isArray(subgraphs)) subgraphs.forEach(withoutLongNamedCopies)
  return graph
}

export function captureOpenWorkflow(): HandedWorkflow | null {
  const open = useWorkflowStore().activeWorkflow
  try {
    open?.changeTracker.prepareForSave()
    if (!open?.activeState) return null
    const workflow = withoutLongNamedCopies(
      JSON.parse(JSON.stringify(open.activeState)),
    )
    return {
      filename: handoffFileName(open.filename.replace(/\.json$/i, '')),
      workflow,
    }
  } catch (error) {
    reportError(error, {
      errorType: 'error_capturing_workflow_for_platform',
      surface: 'platform',
    })
    return null
  }
}

function openWizardTab(url: string): Window | null {
  if (__DISTRIBUTION__ === 'cloud') return window.open(url, '_blank')
  const tab = window.open('', '_blank')
  if (!tab || tab.closed) return tab
  try {
    const link = tab.document.createElement('a')
    link.href = url
    link.rel = 'noreferrer'
    tab.document.body.append(link)
    link.click()
    return tab
  } catch {
    tab.close()
    return null
  }
}

/** Opens Platform's build wizard with this tab as its opener and hands it the open workflow; false when it opened nothing, so the caller's plain link must do the opening. */
export function openPlatformWithWorkflow(
  surface: PlatformLinkSurface,
  correlationId?: string,
): boolean {
  if (handsPopupsToSystemBrowser()) return false
  const handed = captureOpenWorkflow()
  if (!handed) return false
  const nonce = createUuidv4()
  const wizard = openWizardTab(
    workflowHandoffUrl(nonce, surface, correlationId),
  )
  if (!wizard || wizard.closed) return false
  answerWorkflowHandoff({
    ...handed,
    nonce,
    wizard,
    platformOrigin: new URL(getComfyPlatformBaseUrl()).origin,
  })
  return true
}

export function asksForItsOwnTab(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}

/** For a click on a Platform link: opens the build wizard with the open workflow in the link's place, or leaves the click to the link. */
export function handOverWorkflowOnClick(
  event: MouseEvent,
  surface: PlatformLinkSurface,
  correlationId?: string,
): boolean {
  if (
    asksForItsOwnTab(event) ||
    !openPlatformWithWorkflow(surface, correlationId)
  )
    return false
  event.preventDefault()
  return true
}
