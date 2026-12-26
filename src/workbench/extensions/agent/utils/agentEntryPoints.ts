import type {
  AgentEntryPoint,
  AgentErrorContext,
} from '@/platform/workflowErrors/agentErrorContext'

type AskDistribution = 'local' | 'cloud'

interface EntryPointRowCopy {
  node_search: { label: string; description: string }
  model_search: { label: string; link: string }
}

type EntryPointWithRow = keyof EntryPointRowCopy

interface EntryPointPresentation {
  icon?: string
  askKey: string
  cloudAskKey?: string
  intro?: string
}

type EntryPointRows = {
  [K in EntryPointWithRow]: {
    row: EntryPointRowCopy[K]
    cloudRow?: EntryPointRowCopy[K]
  }
}

export const ENTRY_POINTS: Record<AgentEntryPoint, EntryPointPresentation> &
  EntryPointRows = {
  job_failure: {
    icon: 'icon-[lucide--history]',
    askKey: 'agent.entryPoints.job_failure.ask',
    intro: 'A job in my queue failed. Help me understand why and fix it.',
  },
  node_search: {
    icon: 'icon-[lucide--search]',
    askKey: 'agent.entryPoints.node_search.ask',
    cloudAskKey: 'agent.entryPoints.node_search.askCloud',
    row: {
      label: 'nodeSearch.askAgent.findAndInstall',
      description: 'nodeSearch.askAgent.findAndInstallDescription',
    },
    cloudRow: {
      label: 'nodeSearch.askAgent.findAlternative',
      description: 'nodeSearch.askAgent.findAlternativeDescription',
    },
    intro: 'I searched the node library and found no node for this.',
  },
  template_search: {
    icon: 'icon-[lucide--search]',
    askKey: 'agent.entryPoints.template_search.ask',
    intro: 'I searched the templates and found nothing for this.',
  },
  model_search: {
    icon: 'icon-[lucide--search]',
    askKey: 'agent.entryPoints.model_search.ask',
    cloudAskKey: 'agent.entryPoints.model_search.askCloud',
    row: {
      label: 'modelSearch.askAgent.findAndDownload',
      link: 'assetBrowser.askAgent.findAndDownload',
    },
    cloudRow: {
      label: 'modelSearch.askAgent.findSimilar',
      link: 'assetBrowser.askAgent.findSimilar',
    },
    intro: 'I searched my models and found no model for this.',
  },
  download_failure: {
    icon: 'icon-[lucide--download]',
    askKey: 'agent.entryPoints.download_failure.ask',
    intro: 'A model download for a template failed.',
  },
  workflow_issues: {
    askKey: 'agent.entryPoints.workflow_issues.ask',
  },
}

export function entryPointPanelSource(
  entryPoint: AgentEntryPoint | undefined,
): Exclude<AgentEntryPoint, 'workflow_issues'> | 'error_context' {
  return entryPoint === undefined || entryPoint === 'workflow_issues'
    ? 'error_context'
    : entryPoint
}

export function entryPointAskKey(
  entryPoint: AgentEntryPoint,
  distribution: AskDistribution,
): string {
  const presentation = ENTRY_POINTS[entryPoint]
  return distribution === 'cloud'
    ? (presentation.cloudAskKey ?? presentation.askKey)
    : presentation.askKey
}

/** The copy for an entry point's Ask agent row, worded for where it runs. */
export function entryPointRowKeys<K extends EntryPointWithRow>(
  entryPoint: K,
  distribution: AskDistribution,
): EntryPointRowCopy[K] {
  const { row, cloudRow }: EntryPointRows[K] = ENTRY_POINTS[entryPoint]
  return distribution === 'cloud' ? (cloudRow ?? row) : row
}

export function entryPointAskDistribution(
  context: Pick<AgentErrorContext, 'prefersAlternative'>,
  { isCloud }: { isCloud: boolean },
): AskDistribution {
  return isCloud || context.prefersAlternative ? 'cloud' : 'local'
}
