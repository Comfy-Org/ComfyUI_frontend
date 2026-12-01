import type { AgentEntryPoint } from '@/platform/workflowErrors/agentErrorContext'

type AskDistribution = 'local' | 'cloud'

interface EntryPointPresentation {
  icon: string
  askKey: string
  // Where Cloud can't do what the local ask offers (install a node pack,
  // download a model), it asks for an alternative instead.
  cloudAskKey?: string
  intro: string
}

export const ENTRY_POINTS: Record<AgentEntryPoint, EntryPointPresentation> = {
  job_failure: {
    icon: 'icon-[lucide--history]',
    askKey: 'agent.entryPoints.job_failure.ask',
    intro: 'A job in my queue failed. Help me understand why and fix it.'
  },
  node_search: {
    icon: 'icon-[lucide--search]',
    askKey: 'agent.entryPoints.node_search.ask',
    cloudAskKey: 'agent.entryPoints.node_search.askCloud',
    intro: 'I searched the node library and found no node for this.'
  },
  template_search: {
    icon: 'icon-[lucide--search]',
    askKey: 'agent.entryPoints.template_search.ask',
    intro: 'I searched the templates and found nothing for this.'
  },
  model_search: {
    icon: 'icon-[lucide--search]',
    askKey: 'agent.entryPoints.model_search.ask',
    cloudAskKey: 'agent.entryPoints.model_search.askCloud',
    intro: 'I searched my models and found no model for this.'
  },
  download_failure: {
    icon: 'icon-[lucide--download]',
    askKey: 'agent.entryPoints.download_failure.ask',
    intro: 'A model download for a template failed.'
  }
}

export function entryPointAskKey(
  entryPoint: AgentEntryPoint,
  distribution: AskDistribution
): string {
  const presentation = ENTRY_POINTS[entryPoint]
  return distribution === 'cloud'
    ? (presentation.cloudAskKey ?? presentation.askKey)
    : presentation.askKey
}
