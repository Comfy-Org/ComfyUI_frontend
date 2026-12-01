export interface ComposerModelOption {
  id: string
  label: string
  description?: string
}

export const COMPOSER_MODEL_FIXTURE: readonly ComposerModelOption[] = [
  {
    id: 'default',
    label: 'Default',
    description: 'Recommended, high intelligence'
  },
  {
    id: 'fast',
    label: 'Fast',
    description: '90% cheaper'
  },
  {
    id: 'claude-opus-5.5',
    label: 'Claude Opus 5.5'
  },
  {
    id: 'claude-sonnet-5.5',
    label: 'Claude Sonnet 5.5'
  },
  {
    id: 'deepseek-v4.1-flash',
    label: 'DeepSeek v4.1 Flash'
  }
]

export const DEFAULT_COMPOSER_MODEL_ID = COMPOSER_MODEL_FIXTURE[0].id
