import { isCloud } from '@/platform/distribution/types'

export type McpLocalStatus = 'connected' | 'notSetUp' | 'unreachable'

export interface McpSettingsView {
  /** Cloud web shows only the hosted server; Desktop and local add this computer. */
  readonly showLocal: boolean
  /** Status from the dev preview flag; undefined means use the real signal. */
  readonly previewStatus?: McpLocalStatus
  /** Set when the dev preview flag picked this view. */
  readonly isPreview?: boolean
}

const PREVIEWS: Record<string, McpSettingsView> = {
  cloud: { showLocal: false, isPreview: true },
  'desktop-setup': {
    showLocal: true,
    previewStatus: 'notSetUp',
    isPreview: true,
  },
  'desktop-connected': {
    showLocal: true,
    previewStatus: 'connected',
    isPreview: true,
  },
  'desktop-unreachable': {
    showLocal: true,
    previewStatus: 'unreachable',
    isPreview: true,
  },
}

const preview = import.meta.env.DEV
  ? PREVIEWS[
      new URLSearchParams(window.location.search).get('mcpPreview') ?? ''
    ]
  : undefined

/** In dev, `?mcpPreview=cloud|desktop-setup|desktop-connected|desktop-unreachable` forces a state. */
export function getMcpSettingsView(): McpSettingsView {
  return preview ?? { showLocal: !isCloud }
}
