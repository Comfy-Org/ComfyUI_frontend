import type { McpSettingsAction } from '@comfyorg/telemetry/types'

import { getLocalMcpClients } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import {
  CLAUDE_CODE_PLUGIN_COMMANDS,
  CLOUD_MCP_URL,
  COMFY_API_KEYS_URL,
  CURSOR_CLOUD_SERVER,
} from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'

export type McpTargets = 'both' | 'local' | 'cloud'

export const MCP_TARGETS: readonly McpTargets[] = ['both', 'local', 'cloud']

const LOCAL_SERVER = 'comfy-mcp'
const CLOUD_SERVER = 'comfy-cloud'

export type McpSetupAction = {
  readonly text: string
  readonly labelKey: string
  readonly event: McpSettingsAction
}

export interface McpCodeBlock {
  readonly code: string
  readonly labelKey?: string
}

/** One assistant's setup for the chosen targets. Every `*Key` is an i18n key. */
export interface McpSetupPlan {
  readonly action?: McpSetupAction
  readonly blocks: readonly McpCodeBlock[]
  /** Shows the Comfy Cloud server address after the code blocks. */
  readonly address?: { readonly labelKey?: string }
  readonly steps: readonly string[]
  readonly link?: {
    readonly href: string
    readonly labelKey: string
    readonly event: McpSettingsAction
  }
  readonly noteKey?: string
}

interface LocalContext {
  readonly address?: string
  readonly tools?: LocalMcpTools
}

const CLOUD = 'mcpSettings.assistants'
const LOCAL = 'mcpSettings.local.steps'

const COPY_ADDRESS: McpSetupAction = {
  text: CLOUD_MCP_URL,
  labelKey: 'mcpSettings.cloud.copyAddress',
  event: 'copy_address',
}

const CLOUD_STEP_COUNT: Record<McpAssistantId, number> = {
  claude: 2,
  chatgpt: 2,
  cursor: 3,
  claudeCode: 3,
  other: 3,
}

function cloudSteps(id: McpAssistantId) {
  return Array.from(
    { length: CLOUD_STEP_COUNT[id] },
    (_, i) => `${CLOUD}.${id}.step${i + 1}`,
  )
}

const CREATE_KEY_LINK = {
  href: COMFY_API_KEYS_URL,
  labelKey: `${LOCAL}.createKey`,
  event: 'create_api_key',
} as const

function cloudPlan(id: McpAssistantId): McpSetupPlan {
  switch (id) {
    case 'claude':
    case 'chatgpt':
    case 'other':
      return {
        action: COPY_ADDRESS,
        blocks: [],
        address: {},
        steps: cloudSteps(id),
      }
    case 'cursor': {
      const json = JSON.stringify(
        { mcpServers: { [CLOUD_SERVER]: CURSOR_CLOUD_SERVER } },
        null,
        2,
      )
      return {
        action: copyConfig(json),
        blocks: [{ code: json }],
        steps: cloudSteps(id),
        link: CREATE_KEY_LINK,
      }
    }
    case 'claudeCode':
      return {
        action: {
          text: CLAUDE_CODE_PLUGIN_COMMANDS,
          labelKey: `${CLOUD}.claudeCode.action`,
          event: 'copy_commands',
        },
        blocks: [{ code: CLAUDE_CODE_PLUGIN_COMMANDS }],
        steps: cloudSteps(id),
      }
  }
}

function localConfigs(local: LocalContext) {
  const clients = getLocalMcpClients(local.address, local.tools)
  const json = clients.find((c) => c.configFormat === 'json')?.config ?? '{}'
  const shell = clients.find((c) => c.id === 'claude_code')?.config ?? ''
  const server: unknown = JSON.parse(json).mcpServers?.[LOCAL_SERVER]
  return { json, server, shell }
}

function serversJson(local: LocalContext, cloudServer?: object): string {
  const mcpServers = {
    [LOCAL_SERVER]: localConfigs(local).server,
    ...(cloudServer && { [CLOUD_SERVER]: cloudServer }),
  }
  return JSON.stringify({ mcpServers }, null, 2)
}

function copyConfig(text: string): McpSetupAction {
  return {
    text,
    labelKey: `${LOCAL}.copyConfig`,
    event: 'copy_config',
  }
}

function claudeCodePlan(local: LocalContext, withCloud: boolean): McpSetupPlan {
  const { shell } = localConfigs(local)
  if (!withCloud) {
    return {
      action: {
        text: shell,
        labelKey: `${LOCAL}.copyCommand`,
        event: 'copy_commands',
      },
      blocks: [{ code: shell }],
      steps: [`${LOCAL}.terminalRun`],
    }
  }
  return {
    blocks: [
      { code: shell, labelKey: `${LOCAL}.inTerminal` },
      { code: CLAUDE_CODE_PLUGIN_COMMANDS, labelKey: `${LOCAL}.inClaudeCode` },
    ],
    steps: [
      `${LOCAL}.terminalRun`,
      `${LOCAL}.pluginRun`,
      `${CLOUD}.claudeCode.step3`,
    ],
  }
}

/** Setup for one assistant: Cloud web passes `cloud`; Desktop defaults to `both`. */
export function getMcpSetupPlan(
  id: McpAssistantId,
  targets: McpTargets,
  local: LocalContext = {},
): McpSetupPlan {
  if (targets === 'cloud') return cloudPlan(id)
  const withCloud = targets === 'both'

  switch (id) {
    case 'chatgpt':
      return withCloud
        ? { ...cloudPlan(id), noteKey: `${LOCAL}.chatgptCloudOnly` }
        : {
            blocks: [],
            steps: [],
            noteKey: `${LOCAL}.chatgptNoLocal`,
          }
    case 'claude': {
      const { json } = localConfigs(local)
      return {
        action: copyConfig(json),
        blocks: [{ code: json }],
        address: withCloud
          ? { labelKey: `${LOCAL}.cloudAddressLabel` }
          : undefined,
        steps: [
          `${LOCAL}.claudePaste`,
          `${LOCAL}.claudeRestart`,
          ...(withCloud
            ? [`${LOCAL}.claudeCloud`, `${CLOUD}.claude.step2`]
            : []),
        ],
      }
    }
    case 'claudeCode':
      return claudeCodePlan(local, withCloud)
    case 'cursor': {
      const json = serversJson(
        local,
        withCloud ? CURSOR_CLOUD_SERVER : undefined,
      )
      return {
        action: copyConfig(json),
        blocks: [{ code: json }],
        steps: [
          `${LOCAL}.cursorPaste`,
          ...(withCloud ? [`${LOCAL}.cursorKey`] : []),
          `${LOCAL}.restart`,
        ],
        link: withCloud ? CREATE_KEY_LINK : undefined,
      }
    }
    case 'other': {
      const json = serversJson(
        local,
        withCloud ? { url: CLOUD_MCP_URL } : undefined,
      )
      return {
        action: copyConfig(json),
        blocks: [{ code: json }],
        steps: [
          `${LOCAL}.otherPaste`,
          `${LOCAL}.restart`,
          ...(withCloud ? [`${LOCAL}.signIn`] : []),
        ],
      }
    }
  }
}
