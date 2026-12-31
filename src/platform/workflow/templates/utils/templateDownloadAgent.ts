import type { InjectionKey, Ref } from 'vue'

import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

export interface FailedTemplateDownload {
  id: string
  name: string
  reason: 'error' | 'cancelled'
  url?: string
  directory?: string
}

function downloadDetails({
  url,
  directory,
}: FailedTemplateDownload): string | undefined {
  const lines = [
    url && `URL: ${url}`,
    directory && `Folder: ${directory}`,
  ].filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : undefined
}

/**
 * The Ask agent context for failed model downloads on a template's detail
 * page. One failure names its model on the chip; several share one chip.
 */
export function templateDownloadAgentContext(
  templateTitle: string,
  groupLabel: string,
  failures: readonly FailedTemplateDownload[],
): AgentErrorContext {
  return buildEntryPointContext('download_failure', {
    label: failures.length === 1 ? failures[0].name : groupLabel,
    problems: failures.map((failure) => {
      const details = downloadDetails(failure)
      return {
        message: `Downloading ${failure.name} for the template "${templateTitle}" ${
          failure.reason === 'cancelled' ? 'was cancelled' : 'failed'
        }.`,
        ...(details && { details }),
      }
    }),
  })
}

interface TemplateModelSource {
  id: string
  url?: string
  directory?: string
}

/** Adds each failure's URL and folder from the model row with the same id. */
export function withModelSources(
  failures: readonly FailedTemplateDownload[],
  sources: readonly TemplateModelSource[],
): FailedTemplateDownload[] {
  return failures.map((failure) => {
    const source = sources.find(({ id }) => id === failure.id)
    return source
      ? { ...failure, url: source.url, directory: source.directory }
      : failure
  })
}

/** Provided by the template picker, which knows the template and can close. */
export interface TemplateDownloadAgent {
  canAsk: Readonly<Ref<boolean>>
  ask(failures: readonly FailedTemplateDownload[]): void
}

export const TemplateDownloadAgentKey: InjectionKey<TemplateDownloadAgent> =
  Symbol('templateDownloadAgent')
