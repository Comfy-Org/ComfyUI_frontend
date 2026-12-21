/** Hosted Comfy Cloud MCP server. Assistants sign in to it with a Comfy account. */
export const CLOUD_MCP_URL = 'https://cloud.comfy.org/mcp'

export type McpAssistantId =
  | 'claude'
  | 'chatgpt'
  | 'cursor'
  | 'claudeCode'
  | 'other'

/** What the one primary button does: open the assistant, or copy text. */
export type McpAssistantAction =
  | { kind: 'link'; href: string }
  | { kind: 'copy'; text: string }

export interface McpAssistant {
  readonly id: McpAssistantId
  readonly icon: string
  readonly action: McpAssistantAction
  /** Show the "copy the address instead" line under the steps. */
  readonly showFallback: boolean
}

function cursorInstallLink(url: string): string {
  const config = btoa(JSON.stringify({ url }))
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=comfy&config=${encodeURIComponent(config)}`
}

export const CLAUDE_CODE_COMMAND = `claude mcp add --transport http comfy ${CLOUD_MCP_URL}`

export const MCP_ASSISTANTS: readonly McpAssistant[] = [
  {
    id: 'claude',
    icon: 'icon-[comfy--claude]',
    action: { kind: 'link', href: 'https://claude.ai/settings/connectors' },
    showFallback: true,
  },
  {
    id: 'chatgpt',
    icon: 'icon-[comfy--openai]',
    action: { kind: 'link', href: 'https://chatgpt.com/#settings/Connectors' },
    showFallback: true,
  },
  {
    id: 'cursor',
    icon: 'icon-[comfy--cursor]',
    action: { kind: 'link', href: cursorInstallLink(CLOUD_MCP_URL) },
    showFallback: true,
  },
  {
    id: 'claudeCode',
    icon: 'icon-[lucide--square-terminal]',
    action: { kind: 'copy', text: CLAUDE_CODE_COMMAND },
    showFallback: false,
  },
  {
    id: 'other',
    icon: 'icon-[lucide--plug]',
    action: { kind: 'copy', text: CLOUD_MCP_URL },
    showFallback: false,
  },
]
