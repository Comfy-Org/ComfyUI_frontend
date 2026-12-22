import { t } from '@/i18n'

/**
 * How an outside MCP client is shown on the canvas.
 *
 * `clientInfo.name` is self-reported, often missing and never verified, so
 * only names on Cloud MCP's normalized client list (the one used for
 * analytics, `normalizeClientFamily` in comfy-cloud-mcp-server) are shown,
 * using the list's short name. Every other client gets the generic badge.
 */
export interface OutsideClient {
  /** Known product, or `generic` for unknown and nameless clients. */
  kind: 'known' | 'generic'
  /** Short name for the badge. */
  label: string
  icon: string
}

/** Same plug as the "Other" tile in MCP Settings. Not the sparkle: that is Comfy Agent's. */
const GENERIC_ICON = 'icon-[lucide--plug]'

/** Same cap Cloud MCP puts on a raw name before matching it. */
const MAX_CLIENT_NAME_LENGTH = 256

/**
 * Cloud MCP's client families, in the same order and with the same name rules.
 * Families without a mark in the icon set yet show the plug with their listed name.
 * `ComfyUI Agent` (`local-agent-mode-*`) is left out: it is Comfy Agent, which
 * has its own UI, so it never reaches this badge as an outside client.
 */
const KNOWN_CLIENTS: ReadonlyArray<{
  matches: (name: string) => boolean
  label: string
  icon: string
}> = [
  {
    // Family "Claude Code". No Claude Code mark yet: uses the Claude mark.
    matches: (name) => name.includes('claude-code'),
    label: 'Claude Code',
    icon: 'icon-[comfy--claude]',
  },
  {
    // Families "Claude.ai", "Claude API" and "Claude (Toolbox)".
    matches: (name) =>
      name.startsWith('anthropic/claudeai') ||
      name.startsWith('claude-ai') ||
      name.startsWith('claude-user') ||
      name.startsWith('anthropic/api') ||
      name.startsWith('anthropic/toolbox'),
    label: 'Claude',
    icon: 'icon-[comfy--claude]',
  },
  {
    matches: (name) => /^cursor(?:[-/\s]|$)/.test(name),
    label: 'Cursor',
    icon: 'icon-[comfy--cursor]',
  },
  {
    // Family "Codex". No Codex mark yet: uses the OpenAI mark.
    matches: (name) => name.startsWith('codex'),
    label: 'Codex',
    icon: 'icon-[comfy--openai]',
  },
  {
    matches: (name) => name.startsWith('amp-'),
    label: 'Amp',
    icon: GENERIC_ICON,
  },
  {
    matches: (name) => name.startsWith('opencode'),
    label: 'OpenCode',
    icon: GENERIC_ICON,
  },
  {
    matches: (name) => name.startsWith('cline'),
    label: 'Cline',
    icon: GENERIC_ICON,
  },
  {
    matches: (name) => name.startsWith('raycast'),
    label: 'Raycast',
    icon: GENERIC_ICON,
  },
  {
    matches: (name) =>
      name.startsWith('grok-cli') || name.startsWith('grok-shell'),
    label: 'Grok',
    icon: 'icon-[comfy--grok]',
  },
  {
    matches: (name) => name.startsWith('antigravity'),
    label: 'Antigravity',
    icon: GENERIC_ICON,
  },
  {
    // Family "Codex (OpenAI connector)": must stay above ChatGPT, which also matches it.
    matches: (name) => /^openai-mcp(?:[/\s][^\s()]+)?\s*\(codex\)$/.test(name),
    label: 'Codex',
    icon: 'icon-[comfy--openai]',
  },
  {
    matches: (name) => /^openai-mcp(?:[/\s]|$)/.test(name),
    label: 'ChatGPT',
    icon: 'icon-[comfy--openai]',
  },
  {
    matches: (name) => /^copilot(?:[-/\s]|$)/.test(name),
    label: 'Copilot',
    icon: GENERIC_ICON,
  },
  {
    matches: (name) => /^trae(?:[-/\s]|$)/.test(name),
    label: 'Trae',
    icon: GENERIC_ICON,
  },
]

/** Drops a trailing `(via mcp-remote x.y.z)`, as Cloud MCP does. */
function stripProxySuffix(raw: string): string {
  const safe = raw.slice(0, MAX_CLIENT_NAME_LENGTH)
  const match = safe.match(/^(.*?)\s*\(via\s+mcp-remote[^)]*\)\s*$/i)
  return (match ? match[1] : safe).trim()
}

/**
 * Maps an MCP client's `clientInfo.name` to the badge it gets on the canvas.
 * Only names from Cloud MCP's list are ever shown: an unknown, blank or missing
 * name gets the plug and "AI assistant", never the client's own text.
 */
export function resolveOutsideClient(
  name: string | null | undefined,
): OutsideClient {
  const lower = stripProxySuffix(name ?? '').toLowerCase()
  const known = KNOWN_CLIENTS.find(({ matches }) => matches(lower))
  if (known) return { kind: 'known', label: known.label, icon: known.icon }
  return {
    kind: 'generic',
    label: t('outsideAgentEdits.aiAssistant'),
    icon: GENERIC_ICON,
  }
}
