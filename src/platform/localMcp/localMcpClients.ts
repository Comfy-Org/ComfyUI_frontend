import type { LocalMcpClient } from '@comfyorg/telemetry/types'

export const LOCAL_MCP_DOCS_URL =
  'https://github.com/Comfy-Org/comfy-mcp#configure-your-ai-client'

export const LOCAL_MCP_INSTALL_COMMAND =
  'pip install comfy-mcp "comfy-cli>=1.14.0"'

const DEFAULT_ADDRESS_HOSTS = new Set(['127.0.0.1:8188', 'localhost:8188'])

/** `COMFY_LOCAL_URL` value for a ComfyUI off comfy-cli's default address. */
export function getLocalMcpAddress(
  location: Pick<Location, 'protocol' | 'host'>,
): string | undefined {
  if (location.protocol !== 'http:') return undefined
  if (DEFAULT_ADDRESS_HOSTS.has(location.host)) return undefined
  return `http://${location.host}`
}

/** Absolute paths to the tools Desktop installed into its managed Python environment. */
export interface LocalMcpTools {
  readonly comfyMcp: string
  readonly comfy: string
}

interface LocalMcpClientConfig {
  readonly id: LocalMcpClient
  readonly labelKey: string
  readonly configFormat: 'shell' | 'json'
  readonly config: string
  readonly locationKey?: string
}

function isWindowsPath(value: string): boolean {
  return /^[A-Za-z]:[\\/]|^\\\\/.test(value)
}

/** POSIX shells escape `'` as `'\\''`; PowerShell, the Windows default, doubles it. */
function shellQuote(value: string, windows: boolean): string {
  const escaped = value.replaceAll("'", windows ? "''" : `'\\''`)
  return `'${escaped}'`
}

/**
 * Per-client setup snippets, pointed at `address` when it is not the default.
 * With `tools`, the snippets run Desktop's own copies by absolute path, so the
 * client needs nothing on its PATH.
 */
export function getLocalMcpClients(
  address?: string,
  tools?: LocalMcpTools,
  serverName = 'comfy-mcp',
): readonly LocalMcpClientConfig[] {
  const env: Record<string, string> = {
    ...(tools && { COMFY_BIN: tools.comfy }),
    ...(address && { COMFY_LOCAL_URL: address }),
  }
  const hasEnv = Object.keys(env).length > 0
  const command = tools?.comfyMcp ?? 'comfy-mcp'
  const server = { command, ...(hasEnv && { env }) }
  const json = JSON.stringify({ mcpServers: { [serverName]: server } }, null, 2)
  const windows = tools !== undefined && isWindowsPath(command)
  const envFlags = Object.entries(env)
    .map(([key, value]) => ` -e ${shellQuote(`${key}=${value}`, windows)}`)
    .join('')
  const shellCommand = tools ? shellQuote(command, windows) : command
  return [
    {
      id: 'claude_code',
      labelKey: 'localMcp.clients.claudeCode',
      configFormat: 'shell',
      config: `claude mcp add ${serverName}${envFlags} -- ${shellCommand}`,
    },
    {
      id: 'claude_desktop',
      labelKey: 'localMcp.clients.claudeDesktop',
      configFormat: 'json',
      config: json,
      locationKey: 'localMcp.locations.claudeDesktop',
    },
    {
      id: 'cursor',
      labelKey: 'localMcp.clients.cursor',
      configFormat: 'json',
      config: json,
      locationKey: 'localMcp.locations.cursor',
    },
  ]
}
