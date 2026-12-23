import type {
  AgentRequestErrorName,
  AgentRequestPath,
} from '@comfyorg/telemetry/types'

export const AGENT_REQUEST_PATHS = [
  '/agent/threads',
  '/agent/threads/{threadId}/messages',
  '/agent/threads/{threadId}/messages/{messageId}/cancel',
  '/agent/threads/{threadId}/asks/{askId}/answer',
  '/agent/run-mode',
  '/workflows',
  '/upload/image',
  '/other',
] as const

const ROUTE_PATTERNS: ReadonlyArray<{
  segments: ReadonlyArray<string | null>
  path: AgentRequestPath
}> = [
  { segments: ['agent', 'threads'], path: '/agent/threads' },
  {
    segments: ['agent', 'threads', null, 'messages'],
    path: '/agent/threads/{threadId}/messages',
  },
  {
    segments: ['agent', 'threads', null, 'messages', null, 'cancel'],
    path: '/agent/threads/{threadId}/messages/{messageId}/cancel',
  },
  {
    segments: ['agent', 'threads', null, 'asks', null, 'answer'],
    path: '/agent/threads/{threadId}/asks/{askId}/answer',
  },
  { segments: ['agent', 'run-mode'], path: '/agent/run-mode' },
  { segments: ['workflows'], path: '/workflows' },
  { segments: ['upload', 'image'], path: '/upload/image' },
]

export function agentRequestPath(route: string): AgentRequestPath {
  const segments = (route.split(/[?#]/)[0] ?? '').split('/').filter(Boolean)
  const match = ROUTE_PATTERNS.find(
    (pattern) =>
      pattern.segments.length === segments.length &&
      pattern.segments.every(
        (expected, index) => expected === null || expected === segments[index],
      ),
  )
  return match?.path ?? '/other'
}

export const AGENT_REQUEST_ERROR_NAMES = [
  'AgentApiError',
  'AgentResponseUnreadableError',
  'ZodError',
  'TimeoutError',
  'AbortError',
  'TypeError',
  'other',
] as const

const KNOWN_ERROR_NAMES: ReadonlySet<string> = new Set(
  AGENT_REQUEST_ERROR_NAMES,
)

export interface AgentRequestFailureDiagnostics extends Record<
  string,
  string | number | boolean | undefined
> {
  request_path?: AgentRequestPath
  request_status?: number
  request_error?: AgentRequestErrorName
  request_timed_out?: boolean
  request_elapsed_s?: number
}

const failureRoutes = new WeakMap<object, AgentRequestPath | null>()

export function rememberAgentRequestFailure<E>(error: E, route: string): E {
  if (typeof error === 'object' && error !== null) {
    const path = agentRequestPath(route)
    const remembered = failureRoutes.get(error)
    if (remembered === undefined) failureRoutes.set(error, path)
    else if (remembered !== path) failureRoutes.set(error, null)
  }
  return error
}

interface SendAckTiming {
  timedOut: boolean
  elapsedMs: number
}

const sendAckTimings = new WeakMap<object, SendAckTiming>()

export function rememberSendAckTiming<E>(error: E, timing: SendAckTiming): E {
  if (typeof error === 'object' && error !== null)
    sendAckTimings.set(error, timing)
  return error
}

function errorNameOf(error: unknown): AgentRequestErrorName {
  if (!(error instanceof Error)) return 'other'
  return KNOWN_ERROR_NAMES.has(error.name)
    ? (error.name as AgentRequestErrorName)
    : 'other'
}

function statusOf(
  error: unknown,
  name: AgentRequestErrorName,
): number | undefined {
  if (name !== 'AgentApiError') return undefined
  const status = (error as { status?: unknown }).status
  return typeof status === 'number' ? status : undefined
}

export function describeAgentRequestFailure(
  error: unknown,
): AgentRequestFailureDiagnostics {
  const path =
    typeof error === 'object' && error !== null
      ? failureRoutes.get(error)
      : undefined
  if (!path) return {}
  const name = errorNameOf(error)
  const status = statusOf(error, name)
  const timing = sendAckTimings.get(error as object)
  return {
    request_path: path,
    ...(status !== undefined ? { request_status: status } : undefined),
    request_error: name,
    ...(timing && {
      request_timed_out: timing.timedOut,
      request_elapsed_s: Math.max(0, Math.round(timing.elapsedMs / 1000)),
    }),
  }
}

export function agentRequestFailureFingerprint(
  errorType: string,
  diagnostics: AgentRequestFailureDiagnostics,
): string[] | undefined {
  if (!diagnostics.request_path || !diagnostics.request_error) return undefined
  return [
    'agent-request-failure',
    errorType,
    diagnostics.request_path,
    diagnostics.request_error,
  ]
}
