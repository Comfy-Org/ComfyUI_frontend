import type { AgentStatusWsMessage } from './executionTypes'

/**
 * Owns how the shared ComfyApi socket treats Agent messages, so Agent rules
 * live in one place instead of across the socket handler.
 *
 * - `agent_status` updates the `agent` server feature.
 * - Cloud mirrors Agent stream frames (`agent_*`) onto the main socket. The
 *   Agent events socket owns them, so the shared client does not report them
 *   as unknown. Registered listeners still receive them.
 * - A new identity must not inherit the previous account's `agent` feature.
 */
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

export function isMirroredAgentFrame(type: string): boolean {
  return type.startsWith(AGENT_STREAM_PREFIX)
}
