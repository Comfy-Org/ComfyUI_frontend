import {
  combineAbortSignals,
  createTimeoutSignal,
  throwIfAborted,
} from '@comfyorg/api-client/abortSignal'
import { FETCH_RESPONSE_HEADERS_TIMEOUT_MS } from '@comfyorg/api-client/apiTimeouts'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { AssetInfo } from '@comfyorg/ingest-types'
import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { ref } from 'vue'
import type { LocationQuery } from 'vue-router'

import {
  captureGuestCampaign,
  clearGuestCampaign,
  guestCampaign,
  takeHubReturn,
} from '@/platform/cloud/signedOutPreview/guestReturn'
import { api } from '@/scripts/api'

const PREVIEW_MARKER = 'preview'
const ADMISSION_TIMEOUT_MS = 10_000
const ADMITTED_SHARE_KEY = 'Comfy.SignedOutPreview.ShareId'
const SIGNED_IN_RETURN_KEY = 'Comfy.SignedOutPreview.ReturnShareId'

type ProbeOutcome = { body: ArrayBuffer } | 'unlisted' | 'failed'

let admittedBody: ArrayBuffer | undefined

const admittedShareId = ref<string | null>(null)
const probes = new Map<string, Promise<ProbeOutcome>>()
let latestAdmission = 0
let blockedHandler: () => void = () => {}
let guestShareFiles: ReadonlyMap<string, string> = new Map()

export function signedOutPreviewShareId(): string | null {
  return admittedShareId.value
}

export function isSignedOutPreview(): boolean {
  return admittedShareId.value !== null
}

export function onSignedOutPreviewBlocked(handler: () => void) {
  blockedHandler = handler
}

export function previewShareIdFromQuery(query: LocationQuery): string | null {
  const share = query.share
  if (typeof share !== 'string' || share === '') return null
  if (query[PREVIEW_MARKER] !== '1') return null
  return share
}

async function probeOutcome(response: Response): Promise<ProbeOutcome> {
  if (!response.ok) return response.status === 404 ? 'unlisted' : 'failed'
  try {
    return { body: await response.arrayBuffer() }
  } catch {
    return 'failed'
  }
}

function takeEarlyAdmission(shareId: string): Promise<Response> | undefined {
  const served = window.__SHARE_SNAPSHOT__
  if (!served?.admission) return undefined
  const admission = served.shareId === shareId ? served.admission : undefined
  served.admission = undefined
  return admission
}

function askServer(shareId: string): Promise<ProbeOutcome> {
  return fetch(
    api.apiURL(`/signed_out/shares/${encodeURIComponent(shareId)}`),
    {
      credentials: 'omit',
      signal: createTimeoutSignal(ADMISSION_TIMEOUT_MS),
    },
  ).then(probeOutcome, (): ProbeOutcome => 'failed')
}

function admissionOutcome(shareId: string): Promise<ProbeOutcome> {
  const early = takeEarlyAdmission(shareId)
  if (!early) return askServer(shareId)
  return early
    .then(probeOutcome, (): ProbeOutcome => 'failed')
    .then((outcome) => (outcome === 'failed' ? askServer(shareId) : outcome))
}

function probeShare(shareId: string): Promise<ProbeOutcome> {
  let probe = probes.get(shareId)
  if (!probe) {
    probe = admissionOutcome(shareId).then((outcome) => {
      if (outcome !== 'unlisted') probes.delete(shareId)
      return outcome
    })
    probes.set(shareId, probe)
  }
  return probe
}

function rememberedShareId(query: LocationQuery): string | null {
  if (Object.keys(query).length > 0) return null
  return safeSessionStorage.getItem(ADMITTED_SHARE_KEY)
}

export async function admitSignedOutPreview(
  query: LocationQuery,
): Promise<boolean> {
  const admission = ++latestAdmission
  const shareId = previewShareIdFromQuery(query) ?? rememberedShareId(query)
  if (!shareId) return false
  if (admittedShareId.value === shareId) return true
  const outcome = await probeShare(shareId)
  if (admission !== latestAdmission) return false
  if (outcome === 'unlisted') safeSessionStorage.removeItem(ADMITTED_SHARE_KEY)
  if (typeof outcome === 'string') return false
  admittedBody = outcome.body
  const served = window.__SHARE_SNAPSHOT__
  if (served?.shareId === shareId) served.managed = true
  if (query.share === shareId) captureGuestCampaign(shareId, query)
  installGuestApi()
  admittedShareId.value = shareId
  safeSessionStorage.setItem(ADMITTED_SHARE_KEY, shareId)
  return true
}

function storedFileName(url: string): string | undefined {
  try {
    return new URL(url).pathname.split('/').at(-1) || undefined
  } catch {
    return undefined
  }
}

function guestFileEntries({
  name,
  preview_url: url,
}: AssetInfo): [string, string][] {
  if (!url) return []
  const stored = storedFileName(url)
  return stored
    ? [
        [name, url],
        [stored, url],
      ]
    : [[name, url]]
}

export function rememberGuestShareFiles(assets: readonly AssetInfo[]) {
  guestShareFiles = new Map(assets.flatMap(guestFileEntries))
}

export function guestShareFileUrl(filename: string): string | undefined {
  return isSignedOutPreview() ? guestShareFiles.get(filename) : undefined
}

function sharePath(shareId: string): string {
  return `/?share=${encodeURIComponent(shareId)}`
}

export function signUpPath(shareId: string): string {
  const params = guestCampaign(shareId)
  params.set('previousFullPath', encodeURIComponent(sharePath(shareId)))
  return `/cloud/signup?${params}`
}

export function opensAsAppForGuest(
  workflow: ComfyWorkflowJSON,
  {
    narrowScreen,
    returningGuest = false,
  }: { narrowScreen: boolean; returningGuest?: boolean },
): boolean {
  if (!(isSignedOutPreview() || returningGuest) || !narrowScreen) return false
  return (workflow.extra?.linearData?.outputs?.length ?? 0) > 0
}

function leaveGuestViewFor(path: (shareId: string) => string): boolean {
  const shareId = admittedShareId.value
  if (!shareId) return false
  const destination = path(shareId)
  clearGuestCampaign()
  safeSessionStorage.removeItem(ADMITTED_SHARE_KEY)
  safeSessionStorage.setItem(SIGNED_IN_RETURN_KEY, shareId)
  window.location.assign(destination)
  return true
}

export function leaveForSignUp(): boolean {
  return leaveGuestViewFor(signUpPath)
}

export function leaveForSignedInShare(): boolean {
  return leaveGuestViewFor(sharePath)
}

export function takeGuestReturn(shareId: string): boolean {
  if (isSignedOutPreview()) return false
  const fromHub = takeHubReturn(shareId)
  if (safeSessionStorage.getItem(SIGNED_IN_RETURN_KEY) !== shareId)
    return fromHub
  safeSessionStorage.removeItem(SIGNED_IN_RETURN_KEY)
  return true
}

const GUEST_SETTINGS = {
  'Comfy.InstalledVersion': __COMFYUI_FRONTEND_VERSION__,
  'Comfy.TutorialCompleted': true,
  'Comfy.OnboardingCoachmarks.Seen': ['appMode', 'firstRun'],
  'Comfy.Notification.ShowVersionUpdates': false,
  'Comfy.Workflow.Persist': false,
}

const GUEST_STUBS: Record<string, unknown> = {
  '/users': {},
  '/settings': GUEST_SETTINGS,
  '/i18n': {},
  '/userdata': [],
  '/jobs': {
    jobs: [],
    pagination: { offset: 0, limit: 0, total: 0, has_more: false },
  },
  '/assets': { assets: [], total: 0, has_more: false },
}

export function guestRoute(route: string, shareId: string): string {
  const path = route.split('?')[0]
  if (path === '/object_info')
    return `/signed_out/object_info?share_id=${encodeURIComponent(shareId)}`
  const share = /^\/workflows\/published\/([^/]+)$/.exec(path)
  if (share) return `/signed_out/shares/${share[1]}`
  return route
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function isGuestSettingWrite(route: string): boolean {
  return /^\/settings(\/|$)/.test(route.split('?')[0])
}

export const guestFetchApi: typeof api.fetchApi = async (route, options) => {
  const method = (options?.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && isGuestSettingWrite(route)) return jsonResponse({})
  if (method !== 'GET') {
    blockedHandler()
    return jsonResponse(
      { code: 'SIGN_UP_REQUIRED', message: 'Sign up to continue' },
      401,
    )
  }
  const path = route.split('?')[0]
  if (path in GUEST_STUBS) return jsonResponse(GUEST_STUBS[path])
  const shareId = admittedShareId.value
  if (
    shareId &&
    admittedBody &&
    path === `/workflows/published/${encodeURIComponent(shareId)}`
  ) {
    throwIfAborted(options?.signal ?? undefined)
    const body = admittedBody
    admittedBody = undefined
    return new Response(body, {
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const headersDeadline = new AbortController()
  const timer = setTimeout(
    () =>
      headersDeadline.abort(new DOMException('Fetch timeout', 'TimeoutError')),
    FETCH_RESPONSE_HEADERS_TIMEOUT_MS,
  )
  const signal = options?.signal
    ? combineAbortSignals([options.signal, headersDeadline.signal])
    : headersDeadline.signal
  return fetch(api.apiURL(guestRoute(route, admittedShareId.value ?? '')), {
    credentials: 'omit',
    signal,
  }).finally(() => clearTimeout(timer))
}

function guestMediaUrl(route: string): string | undefined {
  const [path, query = ''] = route.split('?')
  if (path !== '/view' && path !== '/viewvideo') return undefined
  const filename = new URLSearchParams(query).get('filename')
  return filename ? guestShareFiles.get(filename) : undefined
}

function installGuestApi() {
  api.fetchApi = guestFetchApi
  const apiURL = api.apiURL.bind(api)
  api.apiURL = (route) => guestMediaUrl(route) ?? apiURL(route)
  api.init = async () => {}
}
