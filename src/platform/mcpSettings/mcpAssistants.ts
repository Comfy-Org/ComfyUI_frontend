import { productLink } from '@/platform/links/productLink'

/** Hosted Comfy Cloud MCP server. Assistants sign in to it with a Comfy account. */
export const CLOUD_MCP_URL = 'https://cloud.comfy.org/mcp'

export const COMFY_API_KEYS_URL = productLink(
  'https://platform.comfy.org/profile/api-keys',
  'mcp_settings',
)

export type McpAssistantId =
  | 'claude'
  | 'chatgpt'
  | 'cursor'
  | 'claudeCode'
  | 'other'

export interface McpAssistant {
  readonly id: McpAssistantId
  readonly icon: string
}

export const MCP_ASSISTANTS: readonly McpAssistant[] = [
  { id: 'claude', icon: 'icon-[comfy--claude]' },
  { id: 'chatgpt', icon: 'icon-[comfy--openai]' },
  { id: 'cursor', icon: 'icon-[comfy--cursor]' },
  { id: 'claudeCode', icon: 'icon-[lucide--square-terminal]' },
  { id: 'other', icon: 'icon-[lucide--plug]' },
]

/** Cursor has no MCP sign-in, so its Cloud entry reads an API key from the environment. */
export const CURSOR_CLOUD_SERVER = {
  url: CLOUD_MCP_URL,
  headers: { 'X-API-Key': '${env:COMFY_API_KEY}' },
}

export function cursorInstallLink(): string {
  const config = btoa(JSON.stringify(CURSOR_CLOUD_SERVER))
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=comfy-cloud&config=${encodeURIComponent(config)}`
}

export const CLAUDE_CODE_PLUGIN_COMMANDS = [
  '/plugin marketplace add Comfy-Org/comfy-skills',
  '/plugin install comfy-cloud@comfy-skills',
].join('\n')
