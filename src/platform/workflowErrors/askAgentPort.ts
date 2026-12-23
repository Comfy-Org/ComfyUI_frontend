import { inject, ref } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

export type AgentErrorReport =
  | { status: 'not_needed' }
  | { status: 'ready'; text: string }
  | { status: 'unavailable' }

export type AgentErrorReportProducer = () => Promise<AgentErrorReport>

export interface AskAgentOptions {
  beforeAttach?: () => Promise<boolean>
  report?: AgentErrorReportProducer
}

export interface AskAgentPort {
  canAskAgent: Readonly<Ref<boolean>>
  askAgentAboutIssues(
    context: AgentErrorContext,
    options?: AskAgentOptions,
  ): Promise<void>
}

export const AskAgentPortKey: InjectionKey<AskAgentPort> =
  Symbol('askAgentPort')

const NO_AGENT: AskAgentPort = {
  canAskAgent: ref(false),
  askAgentAboutIssues: () => Promise.resolve(),
}

export function useAskAgentPort(): AskAgentPort {
  return inject(AskAgentPortKey, NO_AGENT)
}
