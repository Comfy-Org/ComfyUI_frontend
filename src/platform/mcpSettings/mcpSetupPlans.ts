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

/** A link shown inside a step, in place of `{link}` in the step's text. */
export interface McpStepLink {
  readonly href: string
  readonly labelKey: string
  readonly event: McpSettingsAction
}

export type McpStep =
  | string
  | { readonly key: string; readonly link: McpStepLink }

export interface McpCodeBlock {
  readonly code: string
  readonly labelKey?: string
  readonly copyLabelKey: string
  readonly event: McpSettingsAction
}

/** One assistant's setup for the chosen targets. Every `*Key` is an i18n key. */
export interface McpSetupPlan {
  readonly blocks: readonly McpCodeBlock[]
  /** Shows the Comfy Cloud server address after the code blocks. */
  readonly address?: { readonly labelKey?: string }
  readonly steps: readonly McpStep[]
  readonly noteKey?: string
  readonly disconnect?: McpDisconnect
}

/** One line of text. `code` fills the key's placeholders, shown in code font. */
export interface McpTextLine {
  readonly key: string
  readonly code: Readonly<Record<string, string>>
}

/** How to remove Comfy again: short lines, then commands to copy. */
export interface McpDisconnect {
  readonly lines: readonly McpTextLine[]
  readonly blocks: readonly McpCodeBlock[]
}

interface LocalContext {
  readonly address?: string
  readonly tools?: LocalMcpTools
}

const CLOUD = 'mcpSettings.assistants'
const LOCAL = 'mcpSettings.local.steps'

type AddressAssistantId = Exclude<McpAssistantId, 'cursor'>

const CLOUD_STEP_COUNT: Record<AddressAssistantId, number> = {
  claude: 2,
  chatgpt: 2,
  claudeCode: 3,
  other: 3,
}

function cloudSteps(id: AddressAssistantId): McpStep[] {
  return Array.from(
    { length: CLOUD_STEP_COUNT[id] },
    (_, i) => `${CLOUD}.${id}.step${i + 1}`,
  )
}

const CREATE_KEY_LINK: McpStepLink = {
  href: COMFY_API_KEYS_URL,
  labelKey: `${LOCAL}.apiKeyLink`,
  event: 'create_api_key',
}

const CURSOR_KEY_STEP: McpStep = {
  key: `${LOCAL}.cursorKey`,
  link: CREATE_KEY_LINK,
}

function configBlock(code: string): McpCodeBlock {
  return { code, copyLabelKey: `${LOCAL}.copyConfig`, event: 'copy_config' }
}

function commandBlock(
  code: string,
  copyLabelKey: string,
  labelKey?: string,
): McpCodeBlock {
  return { code, labelKey, copyLabelKey, event: 'copy_commands' }
}

function cloudPlan(id: McpAssistantId): McpSetupPlan {
  switch (id) {
    case 'claude':
    case 'chatgpt':
    case 'other':
      return { blocks: [], address: {}, steps: cloudSteps(id) }
    case 'cursor': {
      const json = JSON.stringify(
        { mcpServers: { [CLOUD_SERVER]: CURSOR_CLOUD_SERVER } },
        null,
        2,
      )
      return {
        blocks: [configBlock(json)],
        steps: [
          `${CLOUD}.cursor.step1`,
          CURSOR_KEY_STEP,
          `${CLOUD}.cursor.step2`,
        ],
      }
    }
    case 'claudeCode':
      return {
        blocks: [
          commandBlock(
            CLAUDE_CODE_PLUGIN_COMMANDS,
            `${CLOUD}.claudeCode.action`,
          ),
        ],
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

function claudeCodePlan(local: LocalContext, withCloud: boolean): McpSetupPlan {
  const { shell } = localConfigs(local)
  if (!withCloud) {
    return {
      blocks: [commandBlock(shell, `${LOCAL}.copyCommand`)],
      steps: [`${LOCAL}.terminalRun`],
    }
  }
  return {
    blocks: [
      commandBlock(shell, `${LOCAL}.copyCommand`, `${LOCAL}.inTerminal`),
      commandBlock(
        CLAUDE_CODE_PLUGIN_COMMANDS,
        `${CLOUD}.claudeCode.action`,
        `${LOCAL}.inClaudeCode`,
      ),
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
  const plan = setupPlan(id, targets, local)
  const disconnect = disconnectFor(id, targets)
  return disconnect ? { ...plan, disconnect } : plan
}

const DISCONNECT = 'mcpSettings.disconnect'

const DISCONNECT_CODE = { local: LOCAL_SERVER, cloud: CLOUD_SERVER }

/** Documented in the Claude Code CLI reference; `/plugin uninstall` in a session only opens the panel. */
export const CLAUDE_CODE_PLUGIN_UNINSTALL = `claude plugin uninstall ${CLOUD_SERVER}@comfy-skills`
export const CLAUDE_CODE_MCP_REMOVE = `claude mcp remove ${LOCAL_SERVER}`

function line(key: string): McpTextLine {
  return { key: `${DISCONNECT}.${key}`, code: DISCONNECT_CODE }
}

function removeBlock(code: string, labelKey: string): McpCodeBlock {
  return {
    code,
    labelKey: `${DISCONNECT}.${labelKey}`,
    copyLabelKey: `${LOCAL}.copyCommand`,
    event: 'copy_disconnect_command',
  }
}

function disconnectFor(
  id: McpAssistantId,
  targets: McpTargets,
): McpDisconnect | undefined {
  const local = targets !== 'cloud'
  const cloud = targets !== 'local'
  switch (id) {
    case 'claude':
      return {
        lines: [
          ...(cloud ? [line('claude.cloud')] : []),
          ...(local ? [line('claude.local')] : []),
        ],
        blocks: [],
      }
    case 'claudeCode':
      return {
        lines: [],
        blocks: [
          ...(local
            ? [removeBlock(CLAUDE_CODE_MCP_REMOVE, 'inTerminalLocal')]
            : []),
          ...(cloud
            ? [removeBlock(CLAUDE_CODE_PLUGIN_UNINSTALL, 'inTerminalCloud')]
            : []),
        ],
      }
    case 'cursor':
      return { lines: [line(`cursor.${targets}`)], blocks: [] }
    case 'chatgpt':
      return local && !cloud
        ? undefined
        : { lines: [line('chatgpt')], blocks: [] }
    case 'other':
      return { lines: [line('other')], blocks: [] }
  }
}

function setupPlan(
  id: McpAssistantId,
  targets: McpTargets,
  local: LocalContext,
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
        blocks: [configBlock(json)],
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
        blocks: [configBlock(json)],
        steps: [
          `${LOCAL}.cursorPaste`,
          ...(withCloud ? [CURSOR_KEY_STEP] : []),
          `${LOCAL}.restart`,
        ],
      }
    }
    case 'other': {
      const json = serversJson(
        local,
        withCloud ? { url: CLOUD_MCP_URL } : undefined,
      )
      return {
        blocks: [configBlock(json)],
        steps: [
          `${LOCAL}.otherPaste`,
          `${LOCAL}.restart`,
          ...(withCloud ? [`${LOCAL}.signIn`] : []),
        ],
      }
    }
  }
}
