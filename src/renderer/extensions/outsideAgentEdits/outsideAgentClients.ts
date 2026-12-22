/** Clients with their own icon. Anything else shows a generic icon with its own name. */
export type KnownOutsideClientId =
  | 'claudeCode'
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'chatgpt'

export interface OutsideClient {
  id: KnownOutsideClientId | 'other'
  /** Short name for the badge. */
  label: string
  icon: string
}

/**
 * Known clients, matched on the `clientInfo.name` an MCP client sends when it
 * connects (attribution: BE-28459). Order matters: "claude-code" before
 * "claude". The name patterns are best guesses to confirm against real
 * handshakes.
 */
const KNOWN_CLIENTS: ReadonlyArray<{
  match: RegExp
  client: OutsideClient & { id: KnownOutsideClientId }
}> = [
  {
    match: /claude[-_ ]?code/i,
    // No Claude Code mark in the icon set yet: uses the Claude mark.
    client: {
      id: 'claudeCode',
      label: 'Claude Code',
      icon: 'icon-[comfy--claude]',
    },
  },
  {
    match: /claude/i,
    client: { id: 'claude', label: 'Claude', icon: 'icon-[comfy--claude]' },
  },
  {
    match: /codex/i,
    // No Codex mark in the icon set yet: uses the OpenAI mark.
    client: { id: 'codex', label: 'Codex', icon: 'icon-[comfy--openai]' },
  },
  {
    match: /cursor/i,
    client: { id: 'cursor', label: 'Cursor', icon: 'icon-[comfy--cursor]' },
  },
  {
    match: /chatgpt|openai/i,
    client: { id: 'chatgpt', label: 'ChatGPT', icon: 'icon-[comfy--openai]' },
  },
]

const GENERIC_ICON = 'icon-[lucide--plug]'

/** Maps an MCP client's `clientInfo` to the badge it gets on the canvas. */
export function resolveOutsideClient(clientInfo: {
  name: string
  title?: string
}): OutsideClient {
  const known = KNOWN_CLIENTS.find(({ match }) => match.test(clientInfo.name))
  if (known) return known.client
  return {
    id: 'other',
    label: clientInfo.title || clientInfo.name,
    icon: GENERIC_ICON,
  }
}
