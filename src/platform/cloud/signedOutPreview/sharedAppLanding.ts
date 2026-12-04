import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { IBaseWidget, TWidgetValue } from '@comfyorg/graph-model/widgets'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { isWidgetId, parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WatchStopHandle } from 'vue'
import { ref, watch } from 'vue'
import { z } from 'zod'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import {
  guestReturnPending,
  isSignedOutPreview
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import type { LinearInput } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { SharedWorkflowPayload } from '@/platform/workflow/sharing/types/shareTypes'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { nodeTypeValidForApp, useAppModeStore } from '@/stores/appModeStore'
import { getWidgetIdForNode } from '@/utils/litegraphUtil'

const DRAFT_KEY = 'Comfy.SharedAppLanding.Draft'
const TEXT_WIDGET_TYPES = new Set(['customtext', 'textarea'])
const SETTING_NAMES = ['duration', 'aspect_ratio', 'ratio', 'resolution']
const MAX_SETTINGS = 2
const UPLOAD_NODE = /^Load(Image|Video)/

const WORKFLOW_EXAMPLES: Readonly<
  Record<string, { template: string; model: string }>
> = {
  'e3f2b845-8f2c-4b5a-9caf-eac1029d3e7e': {
    template: 'video_minimax_h3_i2v',
    model: 'MiniMax H3'
  }
}

const zDraft = z.object({
  shareId: z.string(),
  values: z.record(z.string(), z.custom<TWidgetValue>(isWidgetValue))
})

type Draft = z.infer<typeof zDraft>

export interface WorkflowExample {
  src: string
  model: string
}

interface Landing {
  shareId: string
  title: string
  inputs: LinearInput[]
  example?: WorkflowExample
}

const landing = ref<Landing | null>(null)
let stopClosingOnWorkflowChange: WatchStopHandle | undefined

export function useSharedAppLanding() {
  return landing
}

function closeLanding() {
  stopClosingOnWorkflowChange?.()
  stopClosingOnWorkflowChange = undefined
  landing.value = null
}

function closeLandingWhenWorkflowChanges() {
  stopClosingOnWorkflowChange?.()
  const workflowStore = useWorkflowStore()
  stopClosingOnWorkflowChange = watch(
    () => workflowStore.activeWorkflow,
    () => closeLanding()
  )
}

let splashHeld = false

export function holdSplashForLanding(narrowScreen: boolean): boolean {
  splashHeld = narrowScreen && (isSignedOutPreview() || guestReturnPending())
  return splashHeld
}

export function splashHeldForLanding(): boolean {
  return splashHeld
}

export function releaseSplash() {
  if (!splashHeld) return
  splashHeld = false
  document.getElementById('splash-loader')?.remove()
}

export function workflowExample(
  workflowId: string | undefined
): WorkflowExample | undefined {
  const example = workflowId ? WORKFLOW_EXAMPLES[workflowId] : undefined
  if (!example) return undefined
  return {
    src: api.fileURL(`/templates/${example.template}-1.webp`),
    model: example.model
  }
}

function shortName(widget: IBaseWidget): string {
  return widget.name.split('.').at(-1) ?? widget.name
}

function entry(node: LGraphNode, widget: IBaseWidget): LinearInput[] {
  const id = getWidgetIdForNode(node, widget)
  return id ? [[id, widget.label || shortName(widget)]] : []
}

export function chooseLandingInputs(nodes: LGraphNode[]): LinearInput[] {
  const live = nodes.filter(
    (node) =>
      node.mode === LGraphEventMode.ALWAYS && nodeTypeValidForApp(node.type)
  )
  const prompts = live.flatMap((node) =>
    (node.widgets ?? [])
      .filter((widget) => TEXT_WIDGET_TYPES.has(widget.type))
      .map((widget) => [node, widget] as const)
  )
  const main = prompts.at(0)?.[0]
  const settings = main
    ? SETTING_NAMES.flatMap((name) =>
        (main.widgets ?? []).filter((widget) => shortName(widget) === name)
      )
        .slice(0, MAX_SETTINGS)
        .map((widget) => [main, widget] as const)
    : []
  const uploads = live
    .filter((node) => UPLOAD_NODE.test(node.type))
    .flatMap((node) => {
      const picker = node.widgets?.[0]
      return picker ? [[node, picker] as const] : []
    })
  return [...prompts, ...settings, ...uploads].flatMap(([node, widget]) =>
    entry(node, widget)
  )
}

function widgetFor(id: WidgetId): IBaseWidget | undefined {
  const { nodeId, name } = parseWidgetId(id)
  const node = useApp().rootGraph.getNodeById(nodeId)
  return node?.widgets?.find((widget) => widget.name === name)
}

export function saveLandingDraft() {
  if (!landing.value) return
  const { shareId, inputs } = landing.value
  const values = Object.fromEntries(
    inputs.flatMap(([id]) => {
      const widget = isWidgetId(id) ? widgetFor(id) : undefined
      return widget ? [[id, widget.value]] : []
    })
  )
  const draft: Draft = { shareId, values }
  safeSessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
}

function readDraft(): Draft | null {
  const raw = safeSessionStorage.getItem(DRAFT_KEY)
  if (!raw) return null
  try {
    const parsed = zDraft.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function takeDraft(shareId: string): Draft | null {
  const draft = readDraft()
  safeSessionStorage.removeItem(DRAFT_KEY)
  return draft?.shareId === shareId ? draft : null
}

function restoreDraft(draft: Draft) {
  for (const [id, value] of Object.entries(draft.values)) {
    const widget = isWidgetId(id) ? widgetFor(id) : undefined
    if (widget) widget.value = value
  }
}

export function openSharedAppLanding(
  payload: SharedWorkflowPayload,
  {
    narrowScreen,
    returningGuest = false
  }: { narrowScreen: boolean; returningGuest?: boolean }
): boolean {
  if (!narrowScreen || !(isSignedOutPreview() || returningGuest)) {
    closeLanding()
    return false
  }
  const draft = returningGuest ? takeDraft(payload.shareId) : null
  if (draft) restoreDraft(draft)
  const authorInputs = useAppModeStore().selectedInputs
  landing.value = {
    shareId: payload.shareId,
    title: payload.name,
    inputs: authorInputs.length
      ? authorInputs
      : chooseLandingInputs(useApp().rootGraph.nodes),
    example: workflowExample(payload.workflowJson.id)
  }
  closeLandingWhenWorkflowChanges()
  return true
}
