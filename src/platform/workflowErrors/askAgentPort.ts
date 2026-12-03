import { inject, ref } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

/**
 * What a handoff's full diagnostic report turned out to be. `not_needed` means the inline
 * summary already says everything (no runtime error); `unavailable` means a report was needed
 * but could not be generated, so the panel must say so rather than look like `not_needed`.
 */
export type AgentErrorReport =
  | { status: 'not_needed' }
  | { status: 'ready'; text: string }
  | { status: 'unavailable' }

/**
 * Produces the full diagnostic report for a handoff.
 *
 * This is a function rather than a string because the report must not travel inside
 * `AgentErrorContext`: `setErrorContext` stores that context in the composer prompt, and the
 * composer draft is persisted, so a report of a few hundred KB would be written into session
 * state on every handoff. The port is a provide/inject seam and is never serialized, so a
 * producer is safe here and the text only ever exists while the attachment is being built.
 */
export type AgentErrorReportProducer = () => Promise<AgentErrorReport>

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
