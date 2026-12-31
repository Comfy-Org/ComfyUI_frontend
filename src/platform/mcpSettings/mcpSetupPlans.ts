import type { McpSettingsAction } from '@comfyorg/telemetry/types'

import { getLocalMcpClients } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import {
  CHATGPT_APP_URL,
  CLAUDE_ADD_CONNECTOR_URL,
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

export interface McpCodeBlock {
  readonly code: string
  readonly labelKey?: string
  readonly copyLabelKey: string
  readonly event: McpSettingsAction
}

export type McpScope = 'local' | 'cloud'

/** One numbered step. Anything to copy sits inside the step that uses it. */
export interface McpStep {
  readonly key: string
  readonly link?: McpStepLink
  readonly code?: McpCodeBlock
  /** Shows the Comfy Cloud server address to copy. */
  readonly address?: true
  /** Set only when one list mixes Local and Comfy Cloud steps. */
  readonly scope?: McpScope
}

/** A button that adds Comfy Cloud to the assistant from its own site. */
export interface McpAddAction {
  readonly href: string
  readonly noteKey?: string
}

/** One assistant's setup for the chosen targets. Every `*Key` is an i18n key. */
export interface McpSetupPlan {
  readonly steps: readonly McpStep[]
  /** Comfy Cloud only: shown above the Cloud steps, which become the by-hand way. */
  readonly action?: McpAddAction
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

const STEP = 'mcpSettings.step'
const LOCAL = 'mcpSettings.local.steps'

function step(key: string, extra: Omit<McpStep, 'key'> = {}): McpStep {
  return { key: `${STEP}.${key}`, ...extra }
}

function scoped(scope: McpScope, steps: McpStep[]): McpStep[] {
  return steps.map((s) => ({ ...s, scope }))
}

const CREATE_KEY_LINK: McpStepLink = {
  href: COMFY_API_KEYS_URL,
  labelKey: `${LOCAL}.apiKeyLink`,
  event: 'create_api_key',
}

function configBlock(code: string): McpCodeBlock {
  return { code, copyLabelKey: `${LOCAL}.copyConfig`, event: 'copy_config' }
}

function commandBlock(code: string, copyLabelKey: string): McpCodeBlock {
  return { code, copyLabelKey, event: 'copy_commands' }
}

const PLUGIN_BLOCK = commandBlock(
  CLAUDE_CODE_PLUGIN_COMMANDS,
  `${LOCAL}.copyCommands`,
)

const CLAUDE_CLOUD_STEPS: McpStep[] = [
  step('claudeOpenPlugins'),
  step('claudePasteUrl', { address: true }),
  step('claudeContinueSignIn'),
]

const CLAUDE_ACTION: McpAddAction = {
  href: CLAUDE_ADD_CONNECTOR_URL,
  noteKey: 'mcpSettings.cloud.claudeAddNote',
}

const CLAUDE_CODE_CLOUD_STEPS: McpStep[] = [
  step('claudeCodePlugin', { code: PLUGIN_BLOCK }),
  step('claudeCodeMcp'),
  step('claudeCodeSignIn'),
]

function cloudPlan(id: McpAssistantId): McpSetupPlan {
  switch (id) {
    case 'claude':
      return { steps: CLAUDE_CLOUD_STEPS, action: CLAUDE_ACTION }
    case 'chatgpt':
      return {
        steps: [step('chatgptOpenPlugins'), step('connectAndSignIn')],
        action: { href: CHATGPT_APP_URL },
      }
    case 'other':
      return {
        steps: [
          step('otherFind'),
          step('otherPaste', { address: true }),
          step('otherSignIn', { link: CREATE_KEY_LINK }),
        ],
      }
    case 'cursor': {
      const json = JSON.stringify(
        { mcpServers: { [CLOUD_SERVER]: CURSOR_CLOUD_SERVER } },
        null,
        2,
      )
      return {
        steps: [
          step('cursorPaste', { code: configBlock(json) }),
          step('cursorKey', { link: CREATE_KEY_LINK }),
          step('restartCursor'),
        ],
      }
    }
    case 'claudeCode':
      return { steps: CLAUDE_CODE_CLOUD_STEPS }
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
        : { steps: [], noteKey: `${LOCAL}.chatgptNoLocal` }
    case 'claude': {
      const localSteps = [
        step('claudeOpenConfig'),
        step('pasteConfig', { code: configBlock(localConfigs(local).json) }),
        step('restartClaude'),
      ]
      return withCloud
        ? {
            steps: [
              ...scoped('local', localSteps),
              ...scoped('cloud', CLAUDE_CLOUD_STEPS),
            ],
            action: CLAUDE_ACTION,
          }
        : { steps: localSteps }
    }
    case 'claudeCode': {
      const run = step('runInstall', {
        code: commandBlock(localConfigs(local).shell, `${LOCAL}.copyCommand`),
      })
      return {
        steps: withCloud
          ? [
              ...scoped('local', [run]),
              ...scoped('cloud', CLAUDE_CODE_CLOUD_STEPS),
            ]
          : [run],
      }
    }
    case 'cursor': {
      const json = serversJson(
        local,
        withCloud ? CURSOR_CLOUD_SERVER : undefined,
      )
      return {
        steps: [
          step('cursorPaste', { code: configBlock(json) }),
          ...(withCloud
            ? [step('cursorKeyBoth', { link: CREATE_KEY_LINK })]
            : []),
          step('restartCursor'),
        ],
      }
    }
    case 'other': {
      const json = serversJson(
        local,
        withCloud ? { url: CLOUD_MCP_URL } : undefined,
      )
      const localSteps = [
        step('otherFind'),
        step('otherAddConfig', { code: configBlock(json) }),
        step('restartApp'),
      ]
      return {
        steps: withCloud
          ? [
              ...localSteps,
              ...scoped('cloud', [
                step('otherSignIn', { link: CREATE_KEY_LINK }),
              ]),
            ]
          : localSteps,
      }
    }
  }
}
