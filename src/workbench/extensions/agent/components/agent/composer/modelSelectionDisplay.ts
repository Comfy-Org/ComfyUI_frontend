import type {
  AgentModelFeatureGroup,
  AgentModelFeatureSelection,
} from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'

interface ModelMenuEntry {
  readonly id: string
  readonly label: string
  readonly description?: string
}

interface ModelMenuSection {
  readonly id: string
  readonly label: string
  readonly items: readonly ModelMenuEntry[]
}

interface LocalizedCanonical {
  readonly canonical: string
  readonly key: string
}

const KNOWN_OPTION_LABELS = new Map<string, LocalizedCanonical>([
  ['default', { canonical: 'Default', key: 'agent.modelOptionDefault' }],
  ['fast', { canonical: 'Fast', key: 'agent.modelOptionFast' }],
])

const KNOWN_OPTION_DESCRIPTIONS = new Map<string, LocalizedCanonical>([
  [
    'default',
    {
      canonical: 'Recommended, high intelligence',
      key: 'agent.modelOptionDefaultDescription',
    },
  ],
  [
    'fast',
    {
      canonical: '90% cheaper',
      key: 'agent.modelOptionFastDescription',
    },
  ],
])

const KNOWN_GROUP_LABELS = new Map<string, LocalizedCanonical>([
  [
    'recommended',
    {
      canonical: 'Recommended',
      key: 'agent.modelGroupRecommended',
    },
  ],
  [
    'models',
    {
      canonical: 'Models',
      key: 'agent.modelGroupModels',
    },
  ],
])

export function localizeModelLabel(
  selection: Pick<AgentModelFeatureSelection, 'id' | 'label'>,
  t: (key: string) => string,
): string {
  const known = KNOWN_OPTION_LABELS.get(selection.id)
  if (known && selection.label === known.canonical) return t(known.key)
  return selection.label
}

function localizeModelDescription(
  selection: Pick<
    AgentModelFeatureSelection,
    'id' | 'description' | 'show_model' | 'model_label'
  >,
  t: (key: string) => string,
): string | undefined {
  if (selection.description) {
    const known = KNOWN_OPTION_DESCRIPTIONS.get(selection.id)
    if (known && selection.description === known.canonical) return t(known.key)
    return selection.description
  }
  if (selection.show_model && selection.model_label)
    return selection.model_label
  return undefined
}

function localizeModelGroupLabel(
  group: AgentModelFeatureGroup,
  t: (key: string) => string,
): string {
  const known = KNOWN_GROUP_LABELS.get(group.id)
  if (known && group.label === known.canonical) return t(known.key)
  return group.label
}

export function buildModelMenuSections(
  selections: readonly AgentModelFeatureSelection[],
  groups: readonly AgentModelFeatureGroup[],
  t: (key: string) => string,
): ModelMenuSection[] {
  const toEntry = (selection: AgentModelFeatureSelection): ModelMenuEntry => ({
    id: selection.id,
    label: localizeModelLabel(selection, t),
    description: localizeModelDescription(selection, t),
  })

  const groupIds = new Set(groups.map((group) => group.id))
  const ungrouped: ModelMenuEntry[] = []
  const byGroup = new Map<string, ModelMenuEntry[]>()

  for (const selection of selections) {
    const entry = toEntry(selection)
    if (selection.group && groupIds.has(selection.group)) {
      const bucket = byGroup.get(selection.group)
      if (bucket) bucket.push(entry)
      else byGroup.set(selection.group, [entry])
    } else {
      ungrouped.push(entry)
    }
  }

  const sections: ModelMenuSection[] = []
  if (ungrouped.length > 0) {
    sections.push({
      id: 'model',
      label: t('agent.model'),
      items: ungrouped,
    })
  }
  for (const group of groups) {
    const items = byGroup.get(group.id)
    if (items && items.length > 0) {
      sections.push({
        id: group.id,
        label: localizeModelGroupLabel(group, t),
        items,
      })
    }
  }
  return sections
}
