import {
  zAgentBuiltinSkillListResponse,
  zAgentSkill,
  zAgentSkillListResponse,
} from '@comfyorg/ingest-types/zod'

import { withAgentAuth } from '@/platform/auth/agentAuth'
import { AuthStoreError } from '@/platform/auth/stores/authStore'
import {
  parseErrorResponse,
  UNKNOWN_ERROR_CODE,
} from '@/platform/remote/comfyui/errors'
import type {
  BuiltinSkill,
  SkillPack,
  SkillPackPublishRequest,
} from '@/platform/skills/types'
import { MAX_NAME_LENGTH, PACK_NAME_PATTERN } from '@/platform/skills/types'
import { api } from '@/scripts/api'

const LOOPBACK_ONLY_CODE = 'agent_loopback_only'
const ORIGIN_NOT_ALLOWED_CODE = 'origin_not_allowed'
const CLIENT_HEADER = 'X-Comfy-Client'

export class SkillPacksApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message)
    this.name = 'SkillPacksApiError'
  }
}

async function toApiError(response: Response): Promise<SkillPacksApiError> {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  if (
    typeof body === 'object' &&
    body !== null &&
    !('message' in body) &&
    'error' in body &&
    typeof body.error === 'string'
  ) {
    const code =
      'code' in body && typeof body.code === 'string' ? body.code : undefined
    return new SkillPacksApiError(body.error, response.status, code)
  }
  const errorData = await parseErrorResponse(response)
  const code =
    errorData.code === UNKNOWN_ERROR_CODE ? undefined : errorData.code
  return new SkillPacksApiError(errorData.message, response.status, code)
}

export function isLoopbackOnlyRefusal(
  error: unknown,
): error is SkillPacksApiError {
  return (
    error instanceof SkillPacksApiError &&
    error.status === 403 &&
    error.code === LOOPBACK_ONLY_CODE
  )
}

type AgentRequestInit = Parameters<typeof withAgentAuth>[0]

type SkillPacksOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown }

function unwrapSkillPacksOutcome<T>(outcome: SkillPacksOutcome<T>): T {
  if (!outcome.ok) throw outcome.error
  return outcome.value
}

async function withRequiredAgentAuth(
  init: AgentRequestInit,
): Promise<SkillPacksOutcome<AgentRequestInit>> {
  try {
    return { ok: true, value: await withAgentAuth(init) }
  } catch (error) {
    if (error instanceof AuthStoreError) {
      return {
        ok: false,
        error: new SkillPacksApiError(error.message, 401),
      }
    }
    return { ok: false, error }
  }
}

async function withOptionalAgentAuth(
  init: AgentRequestInit,
): Promise<SkillPacksOutcome<AgentRequestInit>> {
  try {
    return { ok: true, value: await withAgentAuth(init) }
  } catch (error) {
    if (error instanceof AuthStoreError) return { ok: true, value: init }
    return { ok: false, error }
  }
}

/** Ingest's 403 for a cookie-only request sent without X-Comfy-Client. */
export function isClientHeaderMissingRefusal(
  error: unknown,
): error is SkillPacksApiError {
  return (
    error instanceof SkillPacksApiError &&
    error.status === 403 &&
    error.code === ORIGIN_NOT_ALLOWED_CODE &&
    error.message.includes(CLIENT_HEADER)
  )
}

export async function listSkillPacks(): Promise<SkillPack[]> {
  const response = await api.fetchApi(
    '/agent/skills',
    unwrapSkillPacksOutcome(await withOptionalAgentAuth({})),
  )
  if (!response.ok) throw await toApiError(response)
  return zAgentSkillListResponse.parse(await response.json()).skills
}

export type BuiltinSkillsListResult =
  | { status: 'ok'; skills: BuiltinSkill[] }
  | { status: 'unavailable' }
  | { status: 'error'; error: unknown }

export async function listBuiltinSkills(): Promise<BuiltinSkillsListResult> {
  try {
    const response = await api.fetchApi('/agent/skills/builtin')
    if (response.status === 404) return { status: 'unavailable' }
    if (!response.ok) {
      return { status: 'error', error: await toApiError(response) }
    }
    const skills = zAgentBuiltinSkillListResponse.parse(
      await response.json(),
    ).skills
    return { status: 'ok', skills }
  } catch (error) {
    return { status: 'error', error }
  }
}

/** Publishing an existing name replaces that pack. */
export async function publishSkillPack(
  payload: SkillPackPublishRequest,
): Promise<SkillPack> {
  const response = await api.fetchApi(
    '/agent/skills',
    unwrapSkillPacksOutcome(
      await withRequiredAgentAuth({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    ),
  )
  if (!response.ok) throw await toApiError(response)
  return zAgentSkill.parse(await response.json())
}

export async function deleteSkillPack(name: string): Promise<void> {
  if (name.length > MAX_NAME_LENGTH || !PACK_NAME_PATTERN.test(name)) {
    unwrapSkillPacksOutcome({
      ok: false,
      error: new SkillPacksApiError('Invalid skill pack name', 400),
    })
  }
  const response = await api.fetchApi(
    `/agent/skills/${encodeURIComponent(name)}`,
    unwrapSkillPacksOutcome(await withRequiredAgentAuth({ method: 'DELETE' })),
  )
  if (!response.ok) throw await toApiError(response)
}
