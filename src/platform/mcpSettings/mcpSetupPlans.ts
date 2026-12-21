import { getLocalMcpClients } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import {
  CLAUDE_CODE_COMMAND,
  CLOUD_MCP_URL,
  MCP_ASSISTANTS,
} from '@/platform/mcpSettings/mcpAssistants'
import type {
  McpAssistantAction,
  McpAssistantId,
} from '@/platform/mcpSettings/mcpAssistants'

export type McpTargets = 'both' | 'local' | 'cloud'

export const MCP_TARGETS: readonly McpTargets[] = ['both', 'local', 'cloud']

const LOCAL_SERVER = 'comfy-local'
const CLOUD_SERVER = 'comfy-cloud'

/** One assistant's setup for the chosen targets. Step and label values are i18n keys. */
export interface McpSetupPlan {
  readonly action?: McpAssistantAction & { readonly labelKey: string }
  readonly code?: string
  readonly steps: readonly string[]
  readonly cloudLink?: string
  readonly noteKey?: string
  readonly showFallback: boolean
}

interface LocalContext {
  readonly address?: string
  readonly tools?: LocalMcpTools
}

function key(id: McpAssistantId, name: string) {
  return `mcpSettings.assistants.${id}.${name}`
}

function cloudPlan(id: McpAssistantId): McpSetupPlan {
  const assistant = MCP_ASSISTANTS.find((a) => a.id === id) ?? MCP_ASSISTANTS[0]
  return {
    action: { ...assistant.action, labelKey: key(id, 'action') },
    code: id === 'claudeCode' ? CLAUDE_CODE_COMMAND : undefined,
    steps: ['step1', 'step2', 'step3'].map((step) => key(id, step)),
    showFallback: assistant.showFallback,
  }
}

function localServerConfig(local: LocalContext) {
  const clients = getLocalMcpClients(local.address, local.tools, LOCAL_SERVER)
  const json = clients.find((c) => c.configFormat === 'json')?.config ?? '{}'
  const shell = clients.find((c) => c.id === 'claude_code')?.config ?? ''
  const server: unknown = JSON.parse(json).mcpServers?.[LOCAL_SERVER]
  return { json, server, shell }
}

function serversJson(local: LocalContext, withCloud: boolean): string {
  const { server } = localServerConfig(local)
  const mcpServers = {
    [LOCAL_SERVER]: server,
    ...(withCloud && { [CLOUD_SERVER]: { url: CLOUD_MCP_URL } }),
  }
  return JSON.stringify({ mcpServers }, null, 2)
}

const LOCAL_STEPS = 'mcpSettings.local.steps'

function copy(text: string, labelKey: string) {
  return { kind: 'copy', text, labelKey } as const
}

/** Setup for one assistant: Cloud web passes `cloud`; Desktop defaults to `both`. */
export function getMcpSetupPlan(
  id: McpAssistantId,
  targets: McpTargets,
  local: LocalContext = {},
): McpSetupPlan {
  if (targets === 'cloud') return cloudPlan(id)

  const withCloud = targets === 'both'
  const signIn = withCloud ? [`${LOCAL_STEPS}.signIn`] : []
  const tryIt = withCloud ? [] : [`${LOCAL_STEPS}.tryIt`]

  switch (id) {
    case 'chatgpt':
      return withCloud
        ? { ...cloudPlan(id), noteKey: `${LOCAL_STEPS}.chatgptCloudOnly` }
        : {
            steps: [],
            noteKey: `${LOCAL_STEPS}.chatgptNoLocal`,
            showFallback: false,
          }
    case 'claude':
      return {
        action: copy(
          localServerConfig(local).json,
          `${LOCAL_STEPS}.copyConfig`,
        ),
        code: localServerConfig(local).json,
        steps: [
          `${LOCAL_STEPS}.claudePaste`,
          `${LOCAL_STEPS}.claudeRestart`,
          ...(withCloud ? [`${LOCAL_STEPS}.claudeCloud`] : tryIt),
        ],
        cloudLink: withCloud
          ? 'https://claude.ai/settings/connectors'
          : undefined,
        showFallback: false,
      }
    case 'claudeCode': {
      const commands = [
        localServerConfig(local).shell,
        ...(withCloud
          ? [`claude mcp add --transport http ${CLOUD_SERVER} ${CLOUD_MCP_URL}`]
          : []),
      ].join('\n')
      return {
        action: copy(commands, `${LOCAL_STEPS}.copyCommands`),
        code: commands,
        steps: [
          `${LOCAL_STEPS}.terminalRun`,
          `${LOCAL_STEPS}.terminalMcp`,
          ...signIn,
          ...tryIt,
        ],
        showFallback: false,
      }
    }
    case 'cursor':
    case 'other': {
      const json = serversJson(local, withCloud)
      return {
        action: copy(json, `${LOCAL_STEPS}.copyConfig`),
        code: json,
        steps: [
          `${LOCAL_STEPS}.${id}Paste`,
          `${LOCAL_STEPS}.restart`,
          ...signIn,
          ...tryIt,
        ],
        showFallback: false,
      }
    }
  }
}
