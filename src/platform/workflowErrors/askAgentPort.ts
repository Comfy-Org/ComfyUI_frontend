import { inject, ref } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

/**
 * Produces the full diagnostic report for a handoff, or undefined when there is nothing
 * beyond the inline summary to send.
 *
 * This is a function rather than a string because the report must not travel inside
 * `AgentErrorContext`: `setErrorContext` stores that context in the composer prompt, and the
 * composer draft is persisted, so a report of a few hundred KB would be written into session
 * state on every handoff. The port is a provide/inject seam and is never serialized, so a
 * producer is safe here and the text only ever exists while the attachment is being built.
 */
export type AgentErrorReportProducer = () => Promise<string | undefined>

export interface AskAgentOptions {
  beforeAttach?: () => Promise<boolean>
  report?: AgentErrorReportProducer
}

export interface AskAgentPort {
  canAskAgent: Readonly<Ref<boolean>>
  /** Attaches an Ask agent context; `beforeAttach` runs after consent and can cancel by resolving false. */
  askAgentAboutIssues(
    context: AgentErrorContext,
    options?: AskAgentOptions
  ): Promise<void>
}

export const AskAgentPortKey: InjectionKey<AskAgentPort> =
  Symbol('askAgentPort')

const NO_AGENT: AskAgentPort = {
  canAskAgent: ref(false),
  askAgentAboutIssues: () => Promise.resolve()
}

export function useAskAgentPort(): AskAgentPort {
  return inject(AskAgentPortKey, NO_AGENT)
}
