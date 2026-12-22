import { isCloud } from '@/platform/distribution/types'

export interface McpSettingsView {
  /** Cloud web shows only the hosted server; Desktop and local add this computer. */
  readonly showLocal: boolean
  /** Set when the dev preview flag picked this view. */
  readonly isPreview?: boolean
  /** Mocked "last used" time from the dev preview flag; null means not used yet. */
  readonly previewLastUsedAt?: number | null
}

const HOUR = 60 * 60 * 1000

function previewFor(name: string): McpSettingsView | undefined {
  switch (name) {
    case 'cloud':
      return { showLocal: false, isPreview: true }
    case 'desktop-setup':
      return { showLocal: true, isPreview: true, previewLastUsedAt: null }
    case 'desktop-used':
      return {
        showLocal: true,
        isPreview: true,
        previewLastUsedAt: Date.now() - 2 * HOUR,
      }
  }
}

const preview = import.meta.env.DEV
  ? previewFor(
      new URLSearchParams(window.location.search).get('mcpPreview') ?? '',
    )
  : undefined

/** In dev, `?mcpPreview=cloud|desktop-setup|desktop-used` forces a state. */
export function getMcpSettingsView(): McpSettingsView {
  return preview ?? { showLocal: !isCloud }
}
