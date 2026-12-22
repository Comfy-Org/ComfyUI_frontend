import type { McpSettingsAction } from '@comfyorg/telemetry/types'

import { getLocalMcpClients } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import {
  CLAUDE_CODE_PLUGIN_COMMANDS,
  CLOUD_MCP_URL,
  COMFY_API_KEYS_URL,
  CURSOR_CLOUD_SERVER,
  cursorInstallLink,
} from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'

export type McpTargets = 'both' | 'local' | 'cloud'

export const MCP_TARGETS: readonly McpTargets[] = ['both', 'local', 'cloud']

const LOCAL_SERVER = 'comfy-mcp'
const CLOUD_SERVER = 'comfy-cloud'
const CLAUDE_CONNECTORS_URL = 'https://claude.ai/settings/connectors'

export type McpSetupAction =
  | { kind: 'link'; href: string; labelKey: string; event: McpSettingsAction }
  | { kind: 'copy'; text: string; labelKey: string; event: McpSettingsAction }

export interface McpCodeBlock {
  readonly code: string
  readonly labelKey?: string
}

/** One assistant's setup for the chosen targets. Every `*Key` is an i18n key. */
export interface McpSetupPlan {
  readonly action?: McpSetupAction
  readonly blocks: readonly McpCodeBlock[]
  readonly steps: readonly string[]
  readonly link?: {
    readonly href: string
    readonly labelKey: string
    readonly event: McpSettingsAction
  }
  readonly noteKey?: string
  readonly address?: { readonly labelKey?: string }
}

interface LocalContext {
  readonly address?: string
  readonly tools?: LocalMcpTools
}

const CLOUD = 'mcpSettings.assistants'
const LOCAL = 'mcpSettings.local.steps'

function cloudSteps(id: McpAssistantId) {
  return ['step1', 'step2', 'step3'].map((step) => `${CLOUD}.${id}.${step}`)
}

function cloudPlan(id: McpAssistantId): McpSetupPlan {
  const label = `${CLOUD}.${id}.action`
  switch (id) {
    case 'claude':
      return {
        action: {
          kind: 'link',
          href: CLAUDE_CONNECTORS_URL,
          labelKey: label,
          event: 'open_assistant',
        },
        blocks: [],
        steps: cloudSteps(id),
        address: { labelKey: `${CLOUD}.${id}.fallback` },
      }
    case 'chatgpt':
      return {
        action: {
          kind: 'link',
          href: 'https://chatgpt.com/#settings/Connectors',
          labelKey: label,
          event: 'open_assistant',
        },
        blocks: [],
        steps: cloudSteps(id),
        address: { labelKey: `${CLOUD}.${id}.fallback` },
      }
    case 'cursor':
      return {
        action: {
          kind: 'link',
          href: cursorInstallLink(),
          labelKey: label,
          event: 'open_assistant',
        },
        blocks: [],
        steps: cloudSteps(id),
        link: {
          href: COMFY_API_KEYS_URL,
          labelKey: `${LOCAL}.createKey`,
          event: 'create_api_key',
        },
      }
    case 'claudeCode':
      return {
        action: {
          kind: 'copy',
          text: CLAUDE_CODE_PLUGIN_COMMANDS,
          labelKey: label,
          event: 'copy_commands',
        },
        blocks: [{ code: CLAUDE_CODE_PLUGIN_COMMANDS }],
        steps: cloudSteps(id),
      }
    case 'other':
      return {
        blocks: [],
        steps: cloudSteps(id),
        address: {},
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
    kind: 'copy',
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
        kind: 'copy',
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
        steps: [
          `${LOCAL}.claudePaste`,
          `${LOCAL}.claudeRestart`,
          ...(withCloud ? [`${LOCAL}.claudeCloud`] : []),
        ],
        link: withCloud
          ? {
              href: CLAUDE_CONNECTORS_URL,
              labelKey: `${LOCAL}.connectCloud`,
              event: 'connect_cloud' as const,
            }
          : undefined,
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
        link: withCloud
          ? {
              href: COMFY_API_KEYS_URL,
              labelKey: `${LOCAL}.createKey`,
              event: 'create_api_key' as const,
            }
          : undefined,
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
