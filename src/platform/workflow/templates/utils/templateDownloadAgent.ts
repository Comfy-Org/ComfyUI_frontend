import type { InjectionKey, Ref } from 'vue'

import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

export interface FailedTemplateDownload {
  name: string
  reason: 'error' | 'cancelled'
}

/**
 * The Ask agent context for failed model downloads on a template's detail
 * page. One failure names its model on the chip; several share one chip.
 */
export function templateDownloadAgentContext(
  templateTitle: string,
  groupLabel: string,
  failures: readonly FailedTemplateDownload[]
): AgentErrorContext {
  return buildEntryPointContext('download_failure', {
    label: failures.length === 1 ? failures[0].name : groupLabel,
    problems: failures.map(({ name, reason }) => ({
      message: `Downloading ${name} for the template "${templateTitle}" ${
        reason === 'cancelled' ? 'was cancelled' : 'failed'
      }.`
    }))
  })
}

/** Provided by the template picker, which knows the template and can close. */
export interface TemplateDownloadAgent {
  canAsk: Readonly<Ref<boolean>>
  ask(failures: readonly FailedTemplateDownload[]): void
}

export const TemplateDownloadAgentKey: InjectionKey<TemplateDownloadAgent> =
  Symbol('templateDownloadAgent')
