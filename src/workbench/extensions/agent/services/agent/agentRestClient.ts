import type {
  AgentAnswerRequest,
  AgentModelSelection,
  AgentUsageStatusResponse,
  AgentPostMessageRequest,
  PaginationInfo,
  UploadImageResponse,
  WorkflowResponse,
} from '@comfyorg/ingest-types'
import {
  zAgentGetDraftResponse,
  zAgentUsageStatusResponse,
  zGetWorkflowContentResponse,
  zUploadImageResponse,
  zWorkflowSidebarFileResponse,
  zWorkflowResponse,
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'
import {
  combineAbortSignals,
  throwIfAborted,
} from '@comfyorg/api-client/abortSignal'

import type {
  AuthRejectionStatus,
  AuthRejectionTags,
} from '@/platform/auth/authRejection'
import {
  authRejectionTags,
  isAuthRejectionStatus,
} from '@/platform/auth/authRejection'
import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'
import { markErrorReported, reportError } from '@comfyorg/telemetry/reportError'
import { api } from '@/scripts/api'
import type { AuthCredential, AuthScheme } from '@comfyorg/api-client/authTypes'

import { refusedAttachmentsMessage } from '@/workbench/extensions/agent/utils/attachmentMessages'
import { withAgentAuth } from './agentAuth'
import { takePendingPreviousCredential } from './agentOwnerHandoff'

import {
  agentRequestFailureFingerprint,
  describeAgentRequestFailure,
  rememberAgentRequestFailure,
  rememberSendAckTiming,
} from './agentRequestFailure'
import type { AgentRequestFailureDiagnostics } from './agentRequestFailure'
import {
  RENDERED_ASK_KINDS,
  zAgentAnswerReceipt,
  zAgentCancelAccepted,
  zAgentError,
  zAgentIdentity,
  zAgentMessages,
  zAgentRunMode,
  zAgentThreads,
  zAgentTurnAccepted,
  zAttachmentRejection,
  zCloudWorkflowIndex,
  zCredentialNotOwnerError,
  zLoopbackOnlyRefusal,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  zAgentModelFeatures,
  zAgentModelSelection,
  zAgentModelSelectionDisabled,
  zAgentModelSelectionSaved,
  zAgentModelUnavailable,
} from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import type {
  AgentModelFeatures,
  AgentModelSelectionSaved,
} from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import type {
  AgentAnswerReceipt,
  AgentCancelAccepted,
  AgentMessages,
  AgentRunModePreference,
  AgentThreadSummary,
  AgentTurnReceipt,
  CloudWorkflowEntry,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

const LIST_PAGE_SIZE = 100
const MAX_LIST_PAGES = 100
const OFFSET_PAGES_IN_FLIGHT = 4
const POST_MESSAGE_TIMEOUT_MS = 60_000

const ANSWER_ASK_TIMEOUT_MS = 15_000
const BUFFERED_UPLOAD_MAX_BYTES = 25 * 1024 * 1024

type AgentApiOperation =
  | 'answer_thread_ask'
  | 'cancel_thread_message'
  | 'delete_thread'
  | 'get_agent_identity'
  | 'get_usage_status'
  | 'get_cloud_workflow'
  | 'get_workflow_content'
  | 'get_workflow_draft'
  | 'get_workflow_sidebar_file'
  | 'get_model_features'
  | 'get_run_mode'
  | 'get_thread_messages'
  | 'hand_off_owner'
  | 'list_cloud_workflows'
  | 'list_threads'
  | 'post_thread_message'
  | 'put_model_preference'
  | 'put_run_mode'
  | 'put_thread_model_selection'
  | 'refresh_credential'
  | 'upload_image'

type ReportedAuthScheme = AuthScheme | 'unreported'
type ReportedAuthCredential = AuthCredential | 'unreported'

const AUTH_REJECTED_MESSAGE = 'Agent API request rejected by authentication'

interface AuthRejection {
  status: AuthRejectionStatus
  operation: AgentApiOperation
  authScheme: ReportedAuthScheme
  credential: ReportedAuthCredential
  body: unknown
  message: string
  diagnostics: AgentRequestFailureDiagnostics
}

function reportAuthRejection({
  status,
  operation,
  authScheme,
  credential,
  body,
  message,
  diagnostics,
}: AuthRejection): boolean {
  let backendTags: AuthRejectionTags
  try {
    backendTags = authRejectionTags(body, message)
  } catch {
    backendTags = {}
  }
  try {
    reportError(new Error(AUTH_REJECTED_MESSAGE), {
      surface: 'agent',
      errorType: 'agent_api_auth_rejected',
      tags: {
        operation,
        status,
        authScheme,
        credential,
        ...backendTags,
        ...diagnostics,
      },
      fingerprint: agentRequestFailureFingerprint(
        'agent_api_auth_rejected',
        diagnostics,
      ),
      level: 'warning',
    })
    return true
  } catch {
    return false
  }
}

export class AgentApiError extends Error {
  readonly status: number
  readonly body: unknown
  readonly retryAfterSeconds?: number
  readonly operation?: string

  constructor(
    message: string,
    status: number,
    body: unknown,
    retryAfterSeconds?: number,
    operation?: string,
  ) {
    super(
      message.trim().length > 0
        ? message
        : `Agent request failed (HTTP ${status})`,
    )
    this.name = 'AgentApiError'
    this.status = status
    this.body = body
    this.retryAfterSeconds = retryAfterSeconds
    this.operation = operation
  }
}

export function isLoopbackOnlyRefusal(error: unknown): error is AgentApiError {
  return (
    error instanceof AgentApiError &&
    error.status === 403 &&
    zLoopbackOnlyRefusal.safeParse(error.body).success
  )
}

export function rateLimitReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  return error instanceof AgentApiError && error.status === 429
    ? { sentryMode: 'never' }
    : {}
}

export function isCredentialNotOwnerRefusal(
  error: unknown,
): error is AgentApiError {
  return (
    error instanceof AgentApiError &&
    error.status === 403 &&
    zCredentialNotOwnerError.safeParse(error.body).success
  )
}

export function isModelUnavailableRefusal(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    error.status === 422 &&
    zAgentModelUnavailable.safeParse(error.body).success
  )
}

export function isModelSelectionDisabledRefusal(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    error.status === 422 &&
    zAgentModelSelectionDisabled.safeParse(error.body).success
  )
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function isRetryableHttpFeaturesError(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    (error.status >= 500 || error.status === 429)
  )
}

export function isInvalidFeaturesResponseError(error: unknown): boolean {
  return (
    error instanceof AgentResponseUnreadableError || error instanceof z.ZodError
  )
}

export function isNetworkFeaturesError(error: unknown): boolean {
  if (isAbortError(error)) return false
  if (error instanceof AgentApiError || isInvalidFeaturesResponseError(error)) {
    return false
  }
  return true
}

export class AgentOwnerHandoffFailedError extends Error {
  constructor(cause: unknown) {
    super('Agent ownership handoff was refused; restart ComfyUI to continue', {
      cause,
    })
    this.name = 'AgentOwnerHandoffFailedError'
  }
}

export class AgentResponseUnreadableError extends Error {
  readonly htmlBody: boolean

  constructor(
    cause: unknown,
    { htmlBody = false }: { htmlBody?: boolean } = {},
  ) {
    super('Unreadable agent response body', { cause })
    this.name = 'AgentResponseUnreadableError'
    this.htmlBody = htmlBody
  }
}

function isHtmlResponse(response: Response): boolean {
  const mediaType = response.headers.get('Content-Type')?.split(';', 1)[0]
  return mediaType?.trim().toLowerCase() === 'text/html'
}

type PaginationStopReason =
  | 'missing_cursor'
  | 'repeated_cursor'
  | 'request_failed'
  | 'offset_shifted'
  | 'page_limit'

type RequestResult<T> = { ok: true; value: T } | { ok: false; cause: unknown }

function paginationFailure<Item>(
  failure: Extract<RequestResult<never>, { ok: false }>,
  items: Item[],
  retainItems: boolean,
): RequestResult<{ items: Item[]; stopReason?: PaginationStopReason }> {
  return retainItems && items.length > 0
    ? { ok: true, value: { items, stopReason: 'request_failed' } }
    : failure
}

export type ThreadListing =
  | { status: 'complete'; threads: AgentThreadSummary[] }
  | {
      status: 'incomplete'
      reason: PaginationStopReason
      threads: AgentThreadSummary[]
    }
  | { status: 'failed'; cause: unknown }
  | { status: 'aborted' }

export type CloudWorkflowRecord = WorkflowResponse

export interface CloudWorkflowListing {
  entries: CloudWorkflowEntry[]
  complete: boolean
}

export type OpenTabsSnapshot = Pick<
  AgentPostMessageRequest,
  'open_tabs' | 'current_tab'
>

export type DraftSnapshot = Required<
  NonNullable<AgentPostMessageRequest['draft']>
>

export interface PostMessageInput {
  content: string
  workflowId?: string
  selection?: Record<string, unknown>
  canvasSelection?: Record<string, unknown>
  attachments?: string[]
  workflowReferences?: AgentPostMessageRequest['workflow_references']
  tabs?: OpenTabsSnapshot
  draft?: DraftSnapshot
  currentTabUnbound?: boolean
  clientMessageId?: string
  modelSelection?: AgentModelSelection
}

const CLIENT_VERSION = `${__COMFYUI_FRONTEND_VERSION__}+${__COMFYUI_FRONTEND_COMMIT__}`

type PostMessageBody = AgentPostMessageRequest & {
  canvas_selection?: Record<string, unknown>
}

function withoutUndefined<T extends object>(fields: T): T {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as T
}

interface IngestErrorBody {
  error: { message: string }
}

function isIngestErrorBody(body: unknown): body is IngestErrorBody {
  if (typeof body !== 'object' || body === null) return false
  const { error } = body as { error?: unknown }
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { message?: unknown }).message === 'string'
  )
}

function parseErrorBody(text: string): unknown {
  if (text.length === 0) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function getBackendErrorMessage(body: unknown): string | undefined {
  const plain = zAgentError.safeParse(body)
  if (plain.success) {
    return typeof plain.data.error === 'string'
      ? plain.data.error
      : plain.data.error.message
  }
  return isIngestErrorBody(body) ? body.error.message : undefined
}

function getErrorMessage(
  body: unknown,
  status: number,
  operation: AgentApiOperation,
  statusText: string,
): string {
  const refused = zAttachmentRejection.safeParse(body)
  if (refused.success) {
    return refusedAttachmentsMessage(
      refused.data.rejected,
      refused.data.rejected_count,
    )
  }

  const backendMessage = getBackendErrorMessage(body)
  const normalizedStatusText = statusText.trim().slice(0, 80)
  const statusTextSuffix =
    !normalizedStatusText ||
    normalizedStatusText.toLowerCase() === 'no error message'
      ? ''
      : ` ${normalizedStatusText}`
  return backendMessage?.trim()
    ? backendMessage
    : `Agent request failed (HTTP ${status}${statusTextSuffix}, ${operation})`
}

const DAY_NAME = 'Mon|Tue|Wed|Thu|Fri|Sat|Sun'
const DAY_NAME_LONG = 'Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday'
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
const MONTH = MONTHS.join('|')
const TIME_OF_DAY = '(\\d{2}):(\\d{2}):(\\d{2})'

const IMF_FIXDATE = new RegExp(
  `^(?:${DAY_NAME}), (\\d{2}) (${MONTH}) (\\d{4}) ${TIME_OF_DAY} GMT$`,
)
const RFC850_DATE = new RegExp(
  `^(?:${DAY_NAME_LONG}), (\\d{2})-(${MONTH})-(\\d{2}) ${TIME_OF_DAY} GMT$`,
)
const ASCTIME_DATE = new RegExp(
  `^(?:${DAY_NAME}) (${MONTH}) (\\d{2}| \\d) ${TIME_OF_DAY} (\\d{4})$`,
)

interface HttpDateFields {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

function monthNumber(name: string): number {
  return MONTHS.indexOf(name) + 1
}

function httpDateInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number {
  const ordinaryInstant = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute,
    Math.min(second, 59),
  )
  return ordinaryInstant + (second === 60 ? 1000 : 0)
}

function hasValidHttpDateFields(fields: HttpDateFields): boolean {
  const { year, hour, minute, second } = fields
  return year >= 1900 && hour <= 23 && minute <= 59 && second <= 60
}

function instantBeforeLeapSecond(instant: number, second: number): number {
  return second === 60 ? instant - 1000 : instant
}

function namesRealCalendarDate(
  fields: HttpDateFields,
  instant: number,
): boolean {
  const { year, month, day, second } = fields
  const utc = new Date(instantBeforeLeapSecond(instant, second))
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  )
}

function expandTwoDigitYear(
  twoDigit: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number {
  const now = new Date(Date.now())
  const candidateYear = Math.floor(now.getUTCFullYear() / 100) * 100 + twoDigit
  const fiftyYearsFromNow = Date.UTC(
    now.getUTCFullYear() + 50,
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours(),
    now.getUTCMinutes(),
    now.getUTCSeconds(),
    now.getUTCMilliseconds(),
  )
  for (const year of [candidateYear + 100, candidateYear]) {
    const candidate = httpDateInstant(year, month, day, hour, minute, second)
    if (candidate <= fiftyYearsFromNow) return year
  }
  return candidateYear - 100
}

function httpDateFields(value: string): HttpDateFields | undefined {
  const imf = IMF_FIXDATE.exec(value)
  if (imf)
    return {
      year: Number(imf[3]),
      month: monthNumber(imf[2]),
      day: Number(imf[1]),
      hour: Number(imf[4]),
      minute: Number(imf[5]),
      second: Number(imf[6]),
    }

  const rfc850 = RFC850_DATE.exec(value)
  if (rfc850) {
    const month = monthNumber(rfc850[2])
    const day = Number(rfc850[1])
    const hour = Number(rfc850[4])
    const minute = Number(rfc850[5])
    const second = Number(rfc850[6])
    return {
      year: expandTwoDigitYear(
        Number(rfc850[3]),
        month,
        day,
        hour,
        minute,
        second,
      ),
      month,
      day,
      hour,
      minute,
      second,
    }
  }

  const asctime = ASCTIME_DATE.exec(value)
  if (asctime)
    return {
      year: Number(asctime[6]),
      month: monthNumber(asctime[1]),
      day: Number(asctime[2].trim()),
      hour: Number(asctime[3]),
      minute: Number(asctime[4]),
      second: Number(asctime[5]),
    }

  return undefined
}

function parseHttpDate(value: string): number | undefined {
  const fields = httpDateFields(value)
  if (fields === undefined) return undefined
  if (!hasValidHttpDateFields(fields)) return undefined
  const { year, month, day, hour, minute, second } = fields
  const instant = httpDateInstant(year, month, day, hour, minute, second)
  return namesRealCalendarDate(fields, instant) ? instant : undefined
}

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined
  if (/^\d+$/.test(header)) return asDelaySeconds(Number(header))
  if (Number.isFinite(Number(header))) return undefined
  const deadline = parseHttpDate(header)
  if (deadline === undefined) return undefined
  return asDelaySeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
}

function asDelaySeconds(seconds: number): number | undefined {
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined
}

function uniqueById<Item extends { id: string }>(items: Item[]): Item[] {
  const seen = new Set<string>()
  return items.filter(({ id }) => {
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function getNextPageCursor(
  cursor: PaginationInfo['next_cursor'],
  seenCursors: ReadonlySet<string>,
): { ok: true; cursor: string } | { ok: false; reason: PaginationStopReason } {
  if (!cursor) return { ok: false, reason: 'missing_cursor' }
  if (seenCursors.has(cursor)) return { ok: false, reason: 'repeated_cursor' }
  return { ok: true, cursor }
}

function retainWorkflowPagesAfterFailure(cause: unknown): boolean {
  const transient =
    cause instanceof AgentApiError
      ? cause.status >= 500
      : cause instanceof TypeError
  if (transient)
    reportError(cause, {
      surface: 'agent',
      errorType: 'agent_cloud_workflow_later_page_failed',
    })
  return transient
}

type OffsetPage<Item> = { items: Item[]; total: number }

function createOffsetWalk<Item>(idOf: (item: Item) => string) {
  const seenIds = new Set<string>()
  let anchorId: string | undefined
  let total: number | undefined

  return {
    accept({ items, total: pageTotal }: OffsetPage<Item>): Item[] | undefined {
      if (total !== undefined && pageTotal !== total) return undefined
      total = pageTotal
      let rows = items
      if (anchorId !== undefined) {
        if (rows.length === 0 || idOf(rows[0]) !== anchorId) return undefined
        rows = rows.slice(1)
      }
      for (const row of rows) {
        const id = idOf(row)
        if (seenIds.has(id)) return undefined
        seenIds.add(id)
      }
      if (rows.length > 0) anchorId = idOf(rows[rows.length - 1])
      return rows
    },
    nextQuery(): string | undefined {
      return anchorId === undefined ? undefined : `&offset=${seenIds.size - 1}`
    },
  }
}

type PageStep<Item> = {
  rows: Item[]
  query?: string
  stopReason?: PaginationStopReason
}

function createPageAdvancer<Item>(offsetIdOf?: (item: Item) => string) {
  const seenCursors = new Set<string>()
  let offsetWalk: ReturnType<typeof createOffsetWalk<Item>> | undefined
  let pageCount = 0

  function nextQuery(
    nextCursor: PaginationInfo['next_cursor'],
    rows: Item[],
  ): Omit<PageStep<Item>, 'rows'> {
    if (offsetWalk) {
      const query = rows.length > 0 ? offsetWalk.nextQuery() : undefined
      return query === undefined ? { stopReason: 'offset_shifted' } : { query }
    }
    const next = getNextPageCursor(nextCursor, seenCursors)
    if (!next.ok) return { stopReason: next.reason }
    seenCursors.add(next.cursor)
    return { query: `&after=${encodeURIComponent(next.cursor)}` }
  }

  return {
    get byOffset(): boolean {
      return offsetWalk !== undefined
    },
    get pagesRead(): number {
      return pageCount
    },
    advance(pagination: PaginationInfo, pageItems: Item[]): PageStep<Item> {
      pageCount++
      if (pageCount === 1 && offsetIdOf && !pagination.next_cursor)
        offsetWalk = createOffsetWalk(offsetIdOf)
      const rows = offsetWalk
        ? offsetWalk.accept({ items: pageItems, total: pagination.total })
        : pageItems
      if (rows === undefined) return { rows: [], stopReason: 'offset_shifted' }
      if (!pagination.has_more) return { rows }
      if (pageCount >= MAX_LIST_PAGES) return { rows, stopReason: 'page_limit' }
      return { rows, ...nextQuery(pagination.next_cursor, rows) }
    },
  }
}

function createOffsetReadAhead<Result>(
  requestPage: (query: string, signal?: AbortSignal) => Promise<Result>,
  walkSignal?: AbortSignal,
) {
  const requested = new Map<
    string,
    { page: Promise<Result>; controller: AbortController }
  >()
  let upcoming: string[] = []

  const offsetOf = (query: string) =>
    Number(new URLSearchParams(query).get('offset'))

  function abortUnless(keep: (query: string) => boolean): void {
    for (const [query, { controller }] of requested) {
      if (keep(query)) continue
      controller.abort()
      requested.delete(query)
    }
  }

  function discard(): void {
    abortUnless(() => false)
    upcoming = []
  }

  return {
    take(query: string): Promise<Result> {
      const page = requested.get(query)?.page ?? requestPage(query, walkSignal)
      requested.delete(query)
      return page
    },
    plan(
      nextQuery: string,
      pageLength: number,
      total: number,
      pagesRead: number,
    ): void {
      const next = offsetOf(nextQuery)
      if (requested.has(nextQuery)) {
        abortUnless((query) => offsetOf(query) >= next)
        upcoming = upcoming.filter((query) => offsetOf(query) >= next)
        return
      }
      const stride = pageLength - 1
      if (stride < 1) return discard()
      const count = Math.min(
        Math.ceil((total - 1 - next) / stride),
        MAX_LIST_PAGES - pagesRead,
      )
      const planned = Array.from(
        { length: Math.max(0, count) },
        (_, index) => `&offset=${next + index * stride}`,
      )
      const keep = new Set(planned)
      abortUnless((query) => keep.has(query))
      upcoming = planned.filter((query) => !requested.has(query))
    },
    fill(): void {
      for (const query of upcoming.splice(
        0,
        OFFSET_PAGES_IN_FLIGHT - requested.size,
      )) {
        const controller = new AbortController()
        const page = requestPage(
          query,
          walkSignal
            ? combineAbortSignals([walkSignal, controller.signal])
            : controller.signal,
        )
        page.catch(() => {})
        requested.set(query, { page, controller })
      }
    },
    discard,
  }
}

export function createAgentRestClient() {
  async function readOptionalErrorText(response: Response): Promise<string> {
    try {
      return await response.text()
    } catch (error) {
      if (isAbortError(error)) throw error
      return ''
    }
  }

  async function toApiError(
    response: Response,
    operation: AgentApiOperation,
    route: string,
    authScheme: ReportedAuthScheme,
    credential: ReportedAuthCredential,
  ): Promise<AgentApiError> {
    const body = parseErrorBody(await readOptionalErrorText(response))
    const backendMessage = getBackendErrorMessage(body)
    const message = getErrorMessage(
      body,
      response.status,
      operation,
      response.statusText,
    )
    const retryAfterSeconds = parseRetryAfter(
      response.headers.get('Retry-After'),
    )
    const apiError = rememberAgentRequestFailure(
      new AgentApiError(
        message,
        response.status,
        body,
        retryAfterSeconds,
        operation,
      ),
      route,
    )
    if (
      !isLoopbackOnlyRefusal(apiError) &&
      !isCredentialNotOwnerRefusal(apiError) &&
      isAuthRejectionStatus(response.status) &&
      reportAuthRejection({
        status: response.status,
        operation,
        authScheme,
        credential,
        body,
        message: backendMessage ?? '',
        diagnostics: describeAgentRequestFailure(apiError),
      })
    ) {
      markErrorReported(apiError)
    }
    return apiError
  }

  async function tryOwnerHandoffRetry(
    apiError: AgentApiError,
    operation: AgentApiOperation,
    route: string,
    init: Parameters<typeof api.fetchApi>[1],
  ): Promise<RequestResult<Response> | undefined> {
    if (
      operation === 'hand_off_owner' ||
      !isCredentialNotOwnerRefusal(apiError)
    )
      return undefined
    const previousCredential = takePendingPreviousCredential()
    if (previousCredential === null) return undefined
    const handoff = await requestResult(
      'hand_off_owner',
      '/agent/owner',
      jsonInit('POST', { previous_credential: previousCredential }),
      z.void(),
      { allowOwnerHandoff: false },
    )
    return handoff.ok
      ? fetchAuthorized(operation, route, init, false)
      : { ok: false, cause: new AgentOwnerHandoffFailedError(handoff.cause) }
  }

  function parseResponseBody<T>(
    response: Response,
    schema: z.ZodType<T>,
    treatBodyFailureAsUnreadable = false,
  ): Promise<RequestResult<T>> {
    return response.status === 204
      ? Promise.resolve(parseAgainst(schema, undefined))
      : response
          .json()
          .then((payload: unknown) => parseAgainst(schema, payload))
          .catch((cause: unknown) => ({
            ok: false,
            cause:
              cause instanceof SyntaxError || treatBodyFailureAsUnreadable
                ? new AgentResponseUnreadableError(cause, {
                    htmlBody:
                      treatBodyFailureAsUnreadable &&
                      cause instanceof SyntaxError &&
                      isHtmlResponse(response),
                  })
                : cause,
          }))
  }

  function parseAgainst<T>(
    schema: z.ZodType<T>,
    payload: unknown,
  ): RequestResult<T> {
    const parsed = schema.safeParse(payload)
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, cause: parsed.error }
  }

  async function fetchAuthorized(
    operation: AgentApiOperation,
    route: string,
    init: Parameters<typeof api.fetchApi>[1],
    allowOwnerHandoff = true,
  ): Promise<RequestResult<Response>> {
    let authScheme: ReportedAuthScheme = 'unreported'
    let credential: ReportedAuthCredential = 'unreported'
    let response: Response
    try {
      response = await api.fetchApi(
        route,
        await withAgentAuth({
          ...init,
          onAuthScheme: (scheme) => {
            authScheme = scheme
          },
          onAuthCredential: (kind) => {
            credential = kind
          },
        }),
      )
    } catch (cause) {
      return { ok: false, cause }
    }
    if (!response.ok) {
      let apiError: AgentApiError
      try {
        apiError = await toApiError(
          response,
          operation,
          route,
          authScheme,
          credential,
        )
      } catch (cause) {
        return { ok: false, cause }
      }
      if (allowOwnerHandoff) {
        const retried = await tryOwnerHandoffRetry(
          apiError,
          operation,
          route,
          init,
        )
        if (retried) return retried
      }
      return { ok: false, cause: apiError }
    }
    return { ok: true, value: response }
  }

  async function requestResult<T>(
    operation: AgentApiOperation,
    route: string,
    init: Parameters<typeof api.fetchApi>[1],
    schema: z.ZodType<T>,
    {
      allowOwnerHandoff = true,
      treatBodyFailureAsUnreadable = false,
    }: {
      allowOwnerHandoff?: boolean
      treatBodyFailureAsUnreadable?: boolean
    } = {},
  ): Promise<RequestResult<T>> {
    const responseResult = await fetchAuthorized(
      operation,
      route,
      init,
      allowOwnerHandoff,
    )
    if (!responseResult.ok) return responseResult
    return parseResponseBody(
      responseResult.value,
      schema,
      treatBodyFailureAsUnreadable,
    )
  }

  async function requestEmpty(
    operation: AgentApiOperation,
    route: string,
    init: Parameters<typeof api.fetchApi>[1],
  ): Promise<void> {
    const responseResult = await fetchAuthorized(operation, route, init)
    if (!responseResult.ok)
      throw rememberAgentRequestFailure(responseResult.cause, route)
  }

  async function requestOutcome<T>(
    operation: AgentApiOperation,
    route: string,
    init: Parameters<typeof api.fetchApi>[1],
    schema: z.ZodType<T>,
  ): Promise<RequestResult<T>> {
    const result = await requestResult(operation, route, init, schema)
    if (!result.ok) {
      return {
        ok: false,
        cause: rememberAgentRequestFailure(result.cause, route),
      }
    }
    return result
  }

  async function request<T>(
    operation: AgentApiOperation,
    route: string,
    init: Parameters<typeof api.fetchApi>[1],
    schema: z.ZodType<T>,
    treatBodyFailureAsUnreadable = false,
    onFailure?: (cause: unknown) => void,
  ): Promise<T> {
    const result = await requestResult(operation, route, init, schema, {
      treatBodyFailureAsUnreadable,
    })
    if (!result.ok) {
      onFailure?.(result.cause)
      throw rememberAgentRequestFailure(result.cause, route)
    }
    return result.value
  }

  function jsonInit(method: string, body: unknown): RequestInit {
    return {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  }

  async function listAllPages<
    Page extends { pagination: PaginationInfo },
    Item,
  >(
    operation: AgentApiOperation,
    path: string,
    schema: z.ZodType<Page>,
    itemsOf: (page: Page) => Item[],
    {
      signal,
      retainItemsOnFailure = () => false,
      offsetIdOf,
    }: {
      signal?: AbortSignal
      retainItemsOnFailure?: (cause: unknown, byOffset: boolean) => boolean
      offsetIdOf?: (item: Item) => string
    } = {},
  ): Promise<
    RequestResult<{ items: Item[]; stopReason?: PaginationStopReason }>
  > {
    const items: Item[] = []
    const advancer = createPageAdvancer(offsetIdOf)
    const separator = path.includes('?') ? '&' : '?'
    const routeFor = (query: string) =>
      `${path}${separator}limit=${LIST_PAGE_SIZE}${query}`
    const readAhead = createOffsetReadAhead(
      (query, requestSignal) =>
        requestResult(
          operation,
          routeFor(query),
          { method: 'GET', signal: requestSignal },
          schema,
        ),
      signal,
    )
    let pageQuery = ''
    try {
      for (;;) {
        const route = routeFor(pageQuery)
        const result = await readAhead.take(pageQuery)
        if (signal?.aborted) return { ok: false, cause: signal.reason }
        if (!result.ok)
          return paginationFailure(
            {
              ok: false,
              cause: rememberAgentRequestFailure(result.cause, route),
            },
            items,
            items.length > 0 &&
              retainItemsOnFailure(result.cause, advancer.byOffset),
          )
        const step = advancer.advance(
          result.value.pagination,
          itemsOf(result.value),
        )
        items.push(...step.rows)
        if (step.stopReason)
          return { ok: true, value: { items, stopReason: step.stopReason } }
        if (step.query === undefined) return { ok: true, value: { items } }
        if (advancer.byOffset)
          readAhead.plan(
            step.query,
            itemsOf(result.value).length,
            result.value.pagination.total,
            advancer.pagesRead,
          )
        readAhead.fill()
        pageQuery = step.query
      }
    } finally {
      readAhead.discard()
    }
  }

  async function postMessage(
    threadId: string,
    req: PostMessageInput,
  ): Promise<AgentTurnReceipt> {
    const body = withoutUndefined<PostMessageBody>({
      content: req.content,
      ask_kinds: [...RENDERED_ASK_KINDS],
      workflow_id: req.workflowId,
      open_tabs: req.tabs?.open_tabs,
      current_tab: req.tabs?.current_tab,
      workflow_references: req.workflowReferences,
      selection: req.selection,
      canvas_selection: req.canvasSelection,
      attachments: req.attachments,
      draft: req.draft && { content: req.draft.content },
      current_tab_unbound: req.currentTabUnbound,
      client_message_id: req.clientMessageId,
      model_selection: req.modelSelection,
      client_id: api.clientId,
      client_version: CLIENT_VERSION,
    })
    const controller = new AbortController()
    const startedAt = Date.now()
    const timeoutId = setTimeout(
      () =>
        controller.abort(
          new DOMException('Agent post message timeout', 'TimeoutError'),
        ),
      POST_MESSAGE_TIMEOUT_MS,
    )
    try {
      return await request(
        'post_thread_message',
        `/agent/threads/${encodeURIComponent(threadId)}/messages`,
        { ...jsonInit('POST', body), signal: controller.signal },
        zAgentTurnAccepted,
        true,
        (cause) =>
          rememberSendAckTiming(cause, {
            timedOut: controller.signal.aborted,
            elapsedMs: Date.now() - startedAt,
          }),
      )
    } finally {
      clearTimeout(timeoutId)
    }
  }

  async function getUsageStatus(
    options: { signal?: AbortSignal } = {},
  ): Promise<AgentUsageStatusResponse> {
    return request(
      'get_usage_status',
      '/agent/usage-status',
      {
        method: 'GET',
        signal: options.signal,
      },
      zAgentUsageStatusResponse,
    )
  }

  async function getMessages(
    threadId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<AgentMessages> {
    return request(
      'get_thread_messages',
      `/agent/threads/${encodeURIComponent(threadId)}/messages`,
      { method: 'GET', signal: options.signal },
      zAgentMessages,
    )
  }

  async function listThreads(
    options: {
      signal?: AbortSignal
      workflowId?: string
    } = {},
  ): Promise<ThreadListing> {
    if (options.signal?.aborted) return { status: 'aborted' }
    const workflowQuery =
      options.workflowId === undefined
        ? ''
        : `?workflow_id=${encodeURIComponent(options.workflowId)}`
    const result = await listAllPages(
      'list_threads',
      `/agent/threads${workflowQuery}`,
      zAgentThreads,
      (page) => page.threads,
      { signal: options.signal, retainItemsOnFailure: () => true },
    )
    if (options.signal?.aborted) return { status: 'aborted' }
    if (!result.ok) return { status: 'failed', cause: result.cause }
    const { items, stopReason } = result.value
    return stopReason
      ? { status: 'incomplete', reason: stopReason, threads: uniqueById(items) }
      : { status: 'complete', threads: items }
  }

  async function getIdentity(): Promise<{ userId: string }> {
    const identity = await request(
      'get_agent_identity',
      '/agent/identity',
      { method: 'GET' },
      zAgentIdentity,
    )
    return { userId: identity.user_id }
  }

  async function getRunMode(): Promise<AgentRunModePreference> {
    return request(
      'get_run_mode',
      '/agent/run-mode',
      { method: 'GET' },
      zAgentRunMode,
    )
  }

  async function putRunMode(
    preference: AgentRunModePreference,
  ): Promise<AgentRunModePreference> {
    return request(
      'put_run_mode',
      '/agent/run-mode',
      jsonInit('PUT', preference),
      zAgentRunMode,
    )
  }

  async function getModelFeatures(
    options: { threadId?: string; signal?: AbortSignal } = {},
  ): Promise<RequestResult<AgentModelFeatures>> {
    const threadQuery =
      options.threadId === undefined
        ? ''
        : `?thread_id=${encodeURIComponent(options.threadId)}`
    return requestOutcome(
      'get_model_features',
      `/agent/features${threadQuery}`,
      { method: 'GET', signal: options.signal },
      zAgentModelFeatures,
    )
  }

  async function putModelPreference(
    selection: AgentModelSelection,
  ): Promise<RequestResult<AgentModelSelectionSaved>> {
    const parsed = zAgentModelSelection.safeParse(selection)
    if (!parsed.success) return { ok: false, cause: parsed.error }
    return requestOutcome(
      'put_model_preference',
      '/agent/model-preference',
      jsonInit('PUT', parsed.data),
      zAgentModelSelectionSaved,
    )
  }

  async function putThreadModelSelection(
    threadId: string,
    selection: AgentModelSelection,
  ): Promise<RequestResult<AgentModelSelectionSaved>> {
    const parsed = zAgentModelSelection.safeParse(selection)
    if (!parsed.success) return { ok: false, cause: parsed.error }
    return requestOutcome(
      'put_thread_model_selection',
      `/agent/threads/${encodeURIComponent(threadId)}/model-selection`,
      jsonInit('PUT', parsed.data),
      zAgentModelSelectionSaved,
    )
  }

  async function listCloudWorkflows(
    options: { signal?: AbortSignal; name?: string } = {},
  ): Promise<CloudWorkflowListing> {
    const result = await listAllPages(
      'list_cloud_workflows',
      options.name === undefined
        ? '/workflows'
        : `/workflows?name=${encodeURIComponent(options.name)}`,
      zCloudWorkflowIndex,
      (page) => page.data,
      {
        signal: options.signal,
        retainItemsOnFailure: (cause, byOffset) =>
          byOffset && retainWorkflowPagesAfterFailure(cause),
        offsetIdOf: (workflow) => workflow.id,
      },
    )
    if (!result.ok) throw result.cause
    const { items, stopReason } = result.value
    return { entries: uniqueById(items), complete: stopReason === undefined }
  }

  async function getCloudWorkflow(
    workflowId: string,
  ): Promise<WorkflowResponse> {
    return request(
      'get_cloud_workflow',
      `/workflows/${encodeURIComponent(workflowId)}`,
      { method: 'GET' },
      zWorkflowResponse,
    )
  }

  async function getWorkflowDraft(
    workflowId: string,
  ): Promise<Record<string, unknown>> {
    const { content } = await request(
      'get_workflow_draft',
      `/agent/draft?workflow_id=${encodeURIComponent(workflowId)}`,
      { method: 'GET' },
      zAgentGetDraftResponse,
    )
    return content
  }

  async function getWorkflowContent(
    workflowId: string,
  ): Promise<Record<string, unknown>> {
    const { workflow_json } = await request(
      'get_workflow_content',
      `/workflows/${encodeURIComponent(workflowId)}/content`,
      { method: 'GET' },
      zGetWorkflowContentResponse,
    )
    return workflow_json
  }

  async function getWorkflowSidebarFile(
    workflowId: string,
  ): Promise<{ path: string }> {
    const response = await request(
      'get_workflow_sidebar_file',
      `/workflows/${encodeURIComponent(workflowId)}/sidebar-file`,
      { method: 'GET' },
      zWorkflowSidebarFileResponse,
    )
    return { path: response.path }
  }

  async function cancelMessage(
    threadId: string,
    messageId: string,
  ): Promise<AgentCancelAccepted> {
    return request(
      'cancel_thread_message',
      `/agent/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/cancel`,
      jsonInit('POST', {}),
      zAgentCancelAccepted,
    )
  }

  async function answerAsk(
    threadId: string,
    askId: string,
    answer: AgentAnswerRequest,
  ): Promise<AgentAnswerReceipt> {
    return request(
      'answer_thread_ask',
      `/agent/threads/${encodeURIComponent(threadId)}/asks/${encodeURIComponent(askId)}/answer`,
      { ...jsonInit('POST', answer), timeoutMs: ANSWER_ASK_TIMEOUT_MS },
      zAgentAnswerReceipt,
    )
  }

  async function deleteThread(threadId: string): Promise<void> {
    await requestEmpty(
      'delete_thread',
      `/agent/threads/${encodeURIComponent(threadId)}`,
      { method: 'DELETE' },
    )
  }

  async function refreshCredential(): Promise<void> {
    await request(
      'refresh_credential',
      '/agent/threads?limit=1',
      { method: 'GET' },
      z.unknown(),
    )
  }

  async function uploadImage(
    image: Blob,
    filename: string,
    signal?: AbortSignal,
  ): Promise<UploadImageResponse> {
    const body =
      image.size <= BUFFERED_UPLOAD_MAX_BYTES
        ? new File([await image.arrayBuffer()], filename, { type: image.type })
        : image
    throwIfAborted(signal)
    const form = new FormData()
    form.append('image', body, filename)
    return request(
      'upload_image',
      '/upload/image',
      {
        method: 'POST',
        body: form,
        signal,
        timeoutMs: signal ? null : undefined,
      },
      zUploadImageResponse,
    )
  }

  return {
    postMessage,
    getUsageStatus,
    getMessages,
    listThreads,
    getIdentity,
    getRunMode,
    putRunMode,
    getModelFeatures,
    putModelPreference,
    putThreadModelSelection,
    listCloudWorkflows,
    getCloudWorkflow,
    getWorkflowDraft,
    getWorkflowContent,
    getWorkflowSidebarFile,
    cancelMessage,
    answerAsk,
    deleteThread,
    refreshCredential,
    uploadImage,
  }
}

export type AgentRestClient = ReturnType<typeof createAgentRestClient>
