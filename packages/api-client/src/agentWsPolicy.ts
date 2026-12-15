import type { AgentStatusWsMessage } from './executionTypes'

const AGENT_FEATURE = 'agent'
const AGENT_STREAM_PREFIX = 'agent_'

type ServerFeatures = Record<string, unknown>

export function withAgentStatus(
  features: ServerFeatures,
  status: AgentStatusWsMessage
): ServerFeatures {
  return { ...features, [AGENT_FEATURE]: status }
}

export function withoutAgentFeature(features: ServerFeatures): ServerFeatures {
  const { [AGENT_FEATURE]: _agent, ...rest } = features
  return rest
}

/** Cloud mirrors Agent stream frames onto the main socket; the Agent events socket owns them. */
export function isMirroredAgentFrame(type: string): boolean {
  return type.startsWith(AGENT_STREAM_PREFIX)
}
