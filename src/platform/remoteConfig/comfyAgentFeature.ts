import type { ComfyAgentFeature } from '@comfyorg/comfyui-api-types'

import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { api } from '@/scripts/api'

export type { ComfyAgentFeature }

function isKnownState(state: unknown): state is ComfyAgentFeature['state'] {
  return state === 'starting' || state === 'ready' || state === 'failed'
}

export function readComfyAgentFeature(): ComfyAgentFeature | undefined {
  if (import.meta.env.VITE_AGENT_STANDALONE === 'true') return undefined
  const agent = api.getServerFeature<
    { state?: unknown; reason?: unknown } | null | undefined
  >(ServerFeatureFlag.AGENT)
  if (!agent || !isKnownState(agent.state)) return undefined
  const { state, reason } = agent
  if (reason === undefined || typeof reason === 'string')
    return agent as ComfyAgentFeature
  return { state }
}

export function isComfyAgentReady(): boolean {
  return readComfyAgentFeature()?.state === 'ready'
}
