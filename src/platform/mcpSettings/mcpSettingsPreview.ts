import { isCloud } from '@/platform/distribution/types'

export type McpLocalStatus = 'connected' | 'notSetUp' | 'unreachable'

export interface McpSettingsView {
  /** Cloud web shows only the hosted server; Desktop and local add this computer. */
  readonly showLocal: boolean
  /** Status from the dev preview flag; undefined means use the real signal. */
  readonly previewStatus?: McpLocalStatus
}

const PREVIEWS: Record<string, McpSettingsView> = {
  cloud: { showLocal: false },
  'desktop-setup': { showLocal: true, previewStatus: 'notSetUp' },
  'desktop-connected': { showLocal: true, previewStatus: 'connected' },
  'desktop-unreachable': { showLocal: true, previewStatus: 'unreachable' },
}

/**
 * Dev-only: `?mcpPreview=cloud|desktop-setup|desktop-connected|desktop-unreachable`
 * forces a state for screenshots. Read once, before any router cleanup.
 */
const preview = import.meta.env.DEV
  ? PREVIEWS[
      new URLSearchParams(window.location.search).get('mcpPreview') ?? ''
    ]
  : undefined

export function getMcpSettingsView(): McpSettingsView {
  return preview ?? { showLocal: !isCloud }
}
