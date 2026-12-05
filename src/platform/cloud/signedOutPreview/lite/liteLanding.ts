import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import {
  isWidgetId,
  parseWidgetId,
  widgetId
} from '@comfyorg/graph-model/widgetId'

import type { LandingDraft } from '@/platform/cloud/signedOutPreview/guestHandoff'
import {
  markGuestReturn,
  sharePath,
  signUpPath,
  storeLandingDraft
} from '@/platform/cloud/signedOutPreview/guestHandoff'
import { workflowExampleSource } from '@/platform/cloud/signedOutPreview/workflowExamples'

export const SHARE_READ_TIMEOUT_MS = 8_000
export const SESSION_READ_TIMEOUT_MS = 3_000

const CAMPAIGN_KEYS = new Set([
  'im_ref',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'gbraid',
  'wbraid'
])
const PROMPT_NAME = /(^|_)(prompt|text)(_|$)/i
const SETTING_NAMES = ['duration', 'aspect_ratio', 'ratio', 'resolution']
const MAX_SETTINGS = 2
const UPLOAD_NODE = /^Load(Image|Video)/
const VIDEO_NODE = /^LoadVideo/
const NOTE_TYPES = new Set(['Note', 'MarkdownNote'])
const INTEGER = /^-?\d+$/

type Scalar = string | number | boolean

interface LiteSlot {
  type: string
  label?: string
  widget?: string
}

interface LiteNode {
  id: string
  type: string
  mode: number
  inputs: LiteSlot[]
  values: unknown
  quarantined: boolean
}

export interface LiteShare {
  shareId: string
  title: string
  graphId: string
  nodes: LiteNode[]
  authorInputs: unknown[]
  files: ReadonlyMap<string, string>
  example?: { src: string; model: string }
}

export type LiteInput =
  | { kind: 'text'; id: string; label: string; value: string }
  | { kind: 'media'; id: string; label: string; src: string; video: boolean }
  | { kind: 'value'; id: string; label: string; value: number | boolean }

type Campaign = readonly (readonly [string, string])[]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function shareIdFrom(search: string): string | null {
  return optionalString(new URLSearchParams(search).get('share')) ?? null
}

export function campaignFrom(search: string): Campaign {
  return [...new URLSearchParams(search)].filter(([key]) =>
    CAMPAIGN_KEYS.has(key)
  )
}

function withCampaign(path: string, campaign: Campaign): string {
  if (campaign.length === 0) return path
  const joiner = path.includes('?') ? '&' : '?'
  return `${path}${joiner}${new URLSearchParams(campaign.map(([key, value]) => [key, value])).toString()}`
}

export function appSharePath(shareId: string, campaign: Campaign): string {
  return withCampaign(sharePath(shareId), campaign)
}

export function appPath(campaign: Campaign): string {
  return withCampaign('/', campaign)
}

export function signUpLink(shareId: string, campaign: Campaign): string {
  return withCampaign(
    `${signUpPath(shareId)}&share=${encodeURIComponent(shareId)}`,
    campaign
  )
}

function readSlot(slot: unknown): LiteSlot[] {
  if (!isRecord(slot)) return []
  const widget = isRecord(slot.widget)
    ? optionalString(slot.widget.name)
    : undefined
  return [
    {
      type: typeof slot.type === 'string' ? slot.type : '',
      label: optionalString(slot.label),
      widget
    }
  ]
}

function readNode(node: unknown): LiteNode[] {
  if (!isRecord(node)) return []
  const { id, type } = node
  if (typeof id !== 'number' && typeof id !== 'string') return []
  if (typeof type !== 'string') return []
  return [
    {
      id: String(id),
      type,
      mode: typeof node.mode === 'number' ? node.mode : LGraphEventMode.ALWAYS,
      inputs: Array.isArray(node.inputs) ? node.inputs.flatMap(readSlot) : [],
      values: node.widgets_values,
      quarantined:
        isRecord(node.properties) &&
        node.properties.proxyWidgetErrorQuarantine !== undefined
    }
  ]
}

function storedFileName(url: string): string | undefined {
  try {
    return new URL(url).pathname.split('/').at(-1) || undefined
  } catch {
    return undefined
  }
}

function readFiles(assets: unknown): Map<string, string> {
  if (!Array.isArray(assets)) return new Map()
  return new Map(
    assets.flatMap((asset): [string, string][] => {
      if (!isRecord(asset)) return []
      const url = optionalString(asset.preview_url)
      if (!url) return []
      const names = [optionalString(asset.name), storedFileName(url)]
      return names.flatMap((name) => (name ? [[name, url]] : []))
    })
  )
}

export function readShare(body: unknown, shareId: string): LiteShare | null {
  if (!isRecord(body) || !isRecord(body.workflow_json)) return null
  const workflow = body.workflow_json
  if (!Array.isArray(workflow.nodes)) return null
  const graphId = optionalString(workflow.id)
  const linearData =
    isRecord(workflow.extra) && isRecord(workflow.extra.linearData)
      ? workflow.extra.linearData
      : undefined
  const example = workflowExampleSource(graphId)
  return {
    shareId: optionalString(body.share_id) ?? shareId,
    title: optionalString(body.name) ?? '',
    graphId: graphId ?? 'root',
    nodes: workflow.nodes.flatMap(readNode),
    authorInputs: Array.isArray(linearData?.inputs) ? linearData.inputs : [],
    files: readFiles(body.assets),
    example: example && { src: example.path, model: example.model }
  }
}

function widgetSlots(node: LiteNode): LiteSlot[] {
  return node.inputs.filter((slot) => slot.widget !== undefined)
}

function isScalar(value: unknown): value is Scalar {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
}

function widgetValue(node: LiteNode, name: string): Scalar | undefined {
  if (node.quarantined) return undefined
  const { values } = node
  if (isRecord(values)) {
    const value = values[name]
    return isScalar(value) ? value : undefined
  }
  if (!Array.isArray(values)) return undefined
  const slots = widgetSlots(node)
  const index = slots.findIndex((slot) => slot.widget === name)
  if (index < 0) return undefined
  if (index > 0 && values.length !== slots.length) return undefined
  const value: unknown = values[index]
  return isScalar(value) ? value : undefined
}

interface WidgetTarget {
  node: LiteNode
  name: string
  id: string
  label: string
}

interface Field {
  id: string
  label: string
}

function slotOf(node: LiteNode, name: string): LiteSlot | undefined {
  return widgetSlots(node).find((slot) => slot.widget === name)
}

function isUploadPicker({ node, name }: WidgetTarget): boolean {
  return UPLOAD_NODE.test(node.type) && widgetSlots(node)[0]?.widget === name
}

function mediaInput(
  share: LiteShare,
  node: LiteNode,
  field: Field,
  value: Scalar
): LiteInput[] {
  const src = typeof value === 'string' ? share.files.get(value) : undefined
  if (!src) return []
  return [{ kind: 'media', ...field, src, video: VIDEO_NODE.test(node.type) }]
}

function fieldInput(
  type: string | undefined,
  field: Field,
  value: Scalar
): LiteInput[] {
  if (type === 'COMBO') return []
  if (typeof value !== 'string') return [{ kind: 'value', ...field, value }]
  return type === 'STRING' ? [{ kind: 'text', ...field, value }] : []
}

function liteInput(share: LiteShare, target: WidgetTarget): LiteInput[] {
  const value = widgetValue(target.node, target.name)
  if (value === undefined) return []
  const slot = slotOf(target.node, target.name)
  const field = { id: target.id, label: slot?.label ?? target.label }
  if (isUploadPicker(target))
    return mediaInput(share, target.node, field, value)
  return fieldInput(slot?.type, field, value)
}

function nodeById(share: LiteShare, id: string): LiteNode | undefined {
  return share.nodes.find((node) => node.id === id)
}

function nodeTarget(share: LiteShare, node: LiteNode, name: string) {
  const id = widgetId(share.graphId, toNodeId(node.id), name)
  return { node, name, id, label: name }
}

function isNumericNodeId(stored: unknown): stored is number | string {
  return (
    typeof stored === 'number' ||
    (typeof stored === 'string' && INTEGER.test(stored))
  )
}

function targetFromWidgetId(
  share: LiteShare,
  stored: WidgetId,
  label: string
): WidgetTarget[] {
  const { nodeId, name } = parseWidgetId(stored)
  const node = nodeById(share, nodeId)
  return node ? [{ node, name, id: stored, label }] : []
}

function targetFromNodeId(
  share: LiteShare,
  stored: number | string,
  name: string
): WidgetTarget[] {
  const node = nodeById(share, String(stored))
  return node ? [nodeTarget(share, node, name)] : []
}

function authorTargets(share: LiteShare, entry: unknown): WidgetTarget[] {
  if (!Array.isArray(entry)) return []
  const [stored, widgetName] = entry
  if (typeof widgetName !== 'string') return []
  if (typeof stored === 'string' && isWidgetId(stored))
    return targetFromWidgetId(share, stored, widgetName)
  return isNumericNodeId(stored)
    ? targetFromNodeId(share, stored, widgetName)
    : []
}

function chosenTargets(share: LiteShare): WidgetTarget[] {
  const live = share.nodes.filter(
    (node) => node.mode === LGraphEventMode.ALWAYS && !NOTE_TYPES.has(node.type)
  )
  const prompts = live.flatMap((node) =>
    widgetSlots(node).flatMap(({ type, widget }) =>
      widget && type === 'STRING' && PROMPT_NAME.test(widget)
        ? [[node, widget] as const]
        : []
    )
  )
  const main = prompts.at(0)?.[0]
  const settings = main
    ? SETTING_NAMES.filter((name) => slotOf(main, name))
        .slice(0, MAX_SETTINGS)
        .map((name) => [main, name] as const)
    : []
  const uploads = live
    .filter((node) => UPLOAD_NODE.test(node.type))
    .flatMap((node) => {
      const picker = widgetSlots(node)[0]?.widget
      return picker ? [[node, picker] as const] : []
    })
  return [...prompts, ...settings, ...uploads].map(([node, name]) =>
    nodeTarget(share, node, name)
  )
}

export function liteInputs(share: LiteShare): LiteInput[] {
  const targets =
    share.authorInputs.length === 0
      ? chosenTargets(share)
      : share.authorInputs.flatMap((entry) => authorTargets(share, entry))
  return targets.flatMap((target) => liteInput(share, target))
}

export function landingDraft(
  shareId: string,
  inputs: readonly LiteInput[],
  edits: ReadonlyMap<string, string>
): LandingDraft {
  return {
    shareId,
    values: Object.fromEntries(
      inputs.flatMap((input) =>
        input.kind === 'text'
          ? [[input.id, edits.get(input.id) ?? input.value]]
          : []
      )
    )
  }
}

export function handOffToSignUp(
  requestedShareId: string,
  share: LiteShare,
  inputs: readonly LiteInput[],
  edits: ReadonlyMap<string, string>,
  campaign: Campaign
): string {
  storeLandingDraft(landingDraft(share.shareId, inputs, edits))
  markGuestReturn(requestedShareId)
  return signUpLink(requestedShareId, campaign)
}

export async function readListedShare(
  shareId: string,
  fetchImpl: typeof fetch
): Promise<LiteShare | null> {
  try {
    const response = await fetchImpl(
      `/api/signed_out/shares/${encodeURIComponent(shareId)}`,
      {
        credentials: 'omit',
        signal: createTimeoutSignal(SHARE_READ_TIMEOUT_MS)
      }
    )
    if (response.status !== 200) return null
    return readShare(await response.json(), shareId)
  } catch {
    return null
  }
}

export async function readsSignedIn(fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const response = await fetchImpl('/api/auth/session', {
      credentials: 'include',
      cache: 'no-store',
      signal: createTimeoutSignal(SESSION_READ_TIMEOUT_MS)
    })
    return response.ok
  } catch {
    return false
  }
}
