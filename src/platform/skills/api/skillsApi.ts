import {
  zAgentSkill,
  zAgentSkillListResponse
} from '@comfyorg/ingest-types/zod'

import { parseErrorResponse } from '@/platform/remote/comfyui/errors'
import { api } from '@/scripts/api'

import type {
  SkillPack,
  SkillPackPublishRequest
} from '@/platform/skills/types'
import { MAX_NAME_LENGTH, PACK_NAME_PATTERN } from '@/platform/skills/types'

/**
 * 400 is corrective; 409 is capacity. List/publish 404 hides the feature,
 * while delete 404 can also mean the pack is already gone.
 */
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

/** The local host refuses agent calls from a non-loopback page address. */
export function isLoopbackOnlyRefusal(
  error: unknown
): error is SkillPacksApiError {
  return (
    error instanceof SkillPacksApiError &&
    error.status === 403 &&
    error.code === LOOPBACK_ONLY_CODE
  )
}

/** Keeps the expected loopback-only refusal out of Sentry; Datadog still counts it. */
export function skillPacksReporting(error: unknown): {
  sentryMode?: 'never'
} {
  return isLoopbackOnlyRefusal(error) ? { sentryMode: 'never' } : {}
}

export async function listSkillPacks(): Promise<SkillPack[]> {
  const response = await api.fetchApi('/agent/skills')
  if (!response.ok) throw await toApiError(response)
  return zAgentSkillListResponse.parse(await response.json()).skills
}

/** Publishing an existing name replaces that pack. */
export async function publishSkillPack(
  payload: SkillPackPublishRequest
): Promise<SkillPack> {
  const response = await api.fetchApi('/agent/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  if (!response.ok) throw await toApiError(response)
  return zAgentSkill.parse(await response.json())
}

export async function deleteSkillPack(name: string): Promise<void> {
  if (name.length > MAX_NAME_LENGTH || !PACK_NAME_PATTERN.test(name)) {
    throw new SkillPacksApiError('Invalid skill pack name', 400)
  }
  const response = await api.fetchApi(
    `/agent/skills/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  )
  if (!response.ok) throw await toApiError(response)
}
