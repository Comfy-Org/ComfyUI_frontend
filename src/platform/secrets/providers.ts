interface ProviderConfig {
  value: string
  label: string
  logo: string
  helpKey?: string
}

const SECRET_PROVIDERS: ProviderConfig[] = [
  {
    value: 'huggingface',
    label: 'HuggingFace',
    logo: '/assets/images/hf-logo.svg',
  },
  { value: 'civitai', label: 'Civitai', logo: '/assets/images/civitai.svg' },
  {
    value: 'runway',
    label: 'Runway',
    logo: '/assets/images/runway.svg',
    helpKey: 'secrets.providerHelp.runway',
  },
  {
    value: 'gemini',
    label: 'Google Gemini',
    logo: '/assets/images/gemini.svg',
    helpKey: 'secrets.providerHelp.gemini',
  },
]

export const DEFAULT_PROVIDER_IDS = ['huggingface', 'civitai'] as const

function findProvider(
  provider: string | undefined,
): ProviderConfig | undefined {
  if (!provider) return undefined
  return SECRET_PROVIDERS.find((p) => p.value === provider)
}

export function getProviderLabel(provider: string | undefined): string {
  if (!provider) return ''
  return findProvider(provider)?.label ?? provider
}

export function getProviderLogo(
  provider: string | undefined,
): string | undefined {
  return findProvider(provider)?.logo
}

export function getProviderHelpKey(
  provider: string | undefined,
): string | undefined {
  return findProvider(provider)?.helpKey
}
