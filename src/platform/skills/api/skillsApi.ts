import {
  zAgentBuiltinSkillListResponse,
  zAgentSkill,
  zAgentSkillListResponse
} from '@comfyorg/ingest-types/zod'

import { withAgentAuth } from '@/platform/auth/agentAuth'
import { parseErrorResponse } from '@/platform/remote/comfyui/errors'
import { api } from '@/scripts/api'
import { AuthStoreError } from '@/stores/authStore'

import type {
  BuiltinSkill,
  SkillPack,
  SkillPackPublishRequest
} from '@/platform/skills/types'
import { MAX_NAME_LENGTH, PACK_NAME_PATTERN } from '@/platform/skills/types'

const LOOPBACK_ONLY_CODE = 'agent_loopback_only'

export class SkillPacksApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string
  ) {
    super(message)
    this.name = 'SkillPacksApiError'
  }
}

/**
 * Agent responses use `{ error }`; ingest uses the canonical ErrorResponse.
 * Preserve either producer's message, preferring explicit `message` fields.
 */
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
  return new SkillPacksApiError(errorData.message, response.status)
}

export function isLoopbackOnlyRefusal(
  error: unknown
): error is SkillPacksApiError {
  return (
    error instanceof SkillPacksApiError &&
    error.status === 403 &&
    error.code === LOOPBACK_ONLY_CODE
  )
}

type AgentRequestInit = Parameters<typeof withAgentAuth>[0]

/**
 * Publish and delete need the caller's credential. A sign-in that cannot
 * produce one is the same refusal as a 401 from the backend, so it gets the
 * same handling instead of surfacing as an unknown error.
 */
async function withRequiredAgentAuth(
  init: AgentRequestInit
): Promise<AgentRequestInit> {
  try {
    return await withAgentAuth(init)
  } catch (error) {
    if (error instanceof AuthStoreError) {
      throw new SkillPacksApiError(error.message, 401)
    }
    throw error
  }
}

/**
 * The local agent lists skill packs for the session alone, so a credential
 * that cannot be produced is left off the request. No other credential is
 * sent in its place.
 */
async function withOptionalAgentAuth(
  init: AgentRequestInit
): Promise<AgentRequestInit> {
  try {
    return await withAgentAuth(init)
  } catch (error) {
    if (error instanceof AuthStoreError) return init
    throw error
  }
}

export async function listSkillPacks(): Promise<SkillPack[]> {
  const response = await api.fetchApi(
    '/agent/skills',
    await withOptionalAgentAuth({})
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
      await response.json()
    ).skills
    return { status: 'ok', skills }
  } catch (error) {
    return { status: 'error', error }
  }
}

/** Publishing an existing name replaces that pack. */
export async function publishSkillPack(
  payload: SkillPackPublishRequest
): Promise<SkillPack> {
  const response = await api.fetchApi(
    '/agent/skills',
    await withRequiredAgentAuth({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
  )
  if (!response.ok) throw await toApiError(response)
  return zAgentSkill.parse(await response.json())
}

export async function deleteSkillPack(name: string): Promise<void> {
  if (name.length > MAX_NAME_LENGTH || !PACK_NAME_PATTERN.test(name)) {
    throw new SkillPacksApiError('Invalid skill pack name', 400)
  }
  const response = await api.fetchApi(
    `/agent/skills/${encodeURIComponent(name)}`,
    await withRequiredAgentAuth({ method: 'DELETE' })
  )
  if (!response.ok) throw await toApiError(response)
}
