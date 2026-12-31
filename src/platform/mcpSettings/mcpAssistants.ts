import { productLink } from '@/platform/links/productLink'

/** Hosted Comfy Cloud MCP server. Assistants sign in to it with a Comfy account. */
export const CLOUD_MCP_URL = 'https://cloud.comfy.org/mcp'

/** Opens Claude's add-custom-connector form with the Comfy Cloud address filled in. */
export const CLAUDE_ADD_CONNECTOR_URL = `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Comfy&connectorUrl=${encodeURIComponent(CLOUD_MCP_URL)}`

/** The public Comfy Cloud page in ChatGPT's plugin directory. */
export const CHATGPT_APP_URL =
  'https://chatgpt.com/plugins/plugin_asdk_app_6ae24f703c9081919dd9866d417a1c2b?open_in_app'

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

/** Cursor has no MCP sign-in, so its Cloud entry reads an API key from the environment. Never a real key. */
export const CURSOR_CLOUD_SERVER = {
  url: CLOUD_MCP_URL,
  headers: { 'X-API-Key': '${env:COMFY_API_KEY}' },
}

export const CLAUDE_CODE_PLUGIN_COMMANDS = [
  '/plugin marketplace add Comfy-Org/comfy-skills',
  '/plugin install comfy-cloud@comfy-skills',
].join('\n')
