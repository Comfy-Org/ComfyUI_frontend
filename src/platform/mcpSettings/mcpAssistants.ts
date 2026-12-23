import type {
  McpSettingsAction,
  McpSettingsAssistant,
} from '@comfyorg/telemetry/types'

import { productLink } from '@/platform/links/productLink'

const CLOUD_MCP_URL = 'https://cloud.comfy.org/mcp'
const CLOUD_SERVER = 'comfy-cloud'
const STEP = 'mcpSettings.step'

export type McpAssistantId =
  | 'claude'
  | 'chatgpt'
  | 'cursor'
  | 'claudeCode'
  | 'other'

/** Something to copy inside a step, with its accessible name and the action it tracks. */
export interface McpCopyValue {
  readonly value: string
  readonly labelKey: string
  readonly action: McpSettingsAction
}

interface McpStepLink {
  readonly href: string
  readonly labelKey: string
  readonly action: McpSettingsAction
}

export interface McpStep {
  readonly key: string
  readonly copy?: McpCopyValue
  readonly link?: McpStepLink
}

/** How to remove Comfy again. `values` fill the text's placeholders in code font. */
export interface McpDisconnect {
  readonly key: string
  readonly values?: Readonly<Record<string, string>>
  readonly copy?: McpCopyValue
}

interface McpAddLink {
  readonly href: string
  readonly noteKey?: string
}

export interface McpAssistant {
  readonly id: McpAssistantId
  readonly telemetryId: McpSettingsAssistant
  readonly icon: string
  readonly addLink?: McpAddLink
  readonly steps: readonly McpStep[]
  readonly disconnect: McpDisconnect
}

const ADDRESS: McpCopyValue = {
  value: CLOUD_MCP_URL,
  labelKey: 'mcpSettings.copyAddress',
  action: 'copy_address',
}

const CREATE_API_KEY: McpStepLink = {
  href: productLink(
    'https://platform.comfy.org/profile/api-keys',
    'mcp_settings',
  ),
  labelKey: 'mcpSettings.apiKeyLink',
  action: 'create_api_key',
}

const CLOUD_SERVER_ENTRY = { url: CLOUD_MCP_URL }

const CURSOR_CONFIG = JSON.stringify(
  { mcpServers: { [CLOUD_SERVER]: CLOUD_SERVER_ENTRY } },
  null,
  2,
)

const CURSOR_INSTALL_LINK = `cursor://anysphere.cursor-deeplink/mcp/install?name=${CLOUD_SERVER}&config=${encodeURIComponent(btoa(JSON.stringify(CLOUD_SERVER_ENTRY)))}`

function step(key: string, extra: Omit<McpStep, 'key'> = {}): McpStep {
  return { key: `${STEP}.${key}`, ...extra }
}

export const MCP_ASSISTANTS: readonly McpAssistant[] = [
  {
    id: 'claude',
    telemetryId: 'claude',
    icon: 'icon-[comfy--claude]',
    addLink: {
      href: `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Comfy&connectorUrl=${encodeURIComponent(CLOUD_MCP_URL)}`,
      noteKey: 'mcpSettings.claudeAddNote',
    },
    steps: [
      step('claudeOpenPlugins'),
      step('pasteServerUrl', { copy: ADDRESS }),
      step('claudeContinueAdd'),
      step('claudeSignInBrowser'),
    ],
    disconnect: { key: 'mcpSettings.disconnect.claude' },
  },
  {
    id: 'chatgpt',
    telemetryId: 'chatgpt',
    icon: 'icon-[comfy--openai]',
    addLink: {
      href: 'https://chatgpt.com/plugins/plugin_asdk_app_6ae24f703c9081919dd9866d417a1c2b?open_in_app',
    },
    steps: [step('chatgptOpenPlugins'), step('connectAndSignIn')],
    disconnect: { key: 'mcpSettings.disconnect.chatgpt' },
  },
  {
    id: 'cursor',
    telemetryId: 'cursor',
    icon: 'icon-[comfy--grok]',
    addLink: {
      href: CURSOR_INSTALL_LINK,
      noteKey: 'mcpSettings.cursorAddNote',
    },
    steps: [
      step('cursorPaste', {
        copy: {
          value: CURSOR_CONFIG,
          labelKey: 'mcpSettings.copyConfig',
          action: 'copy_config',
        },
      }),
      step('restartCursor'),
      step('cursorConnect'),
      step('signInChooseWorkspace'),
    ],
    disconnect: {
      key: 'mcpSettings.disconnect.cursor',
      values: { server: CLOUD_SERVER },
    },
  },
  {
    id: 'claudeCode',
    telemetryId: 'claude_code',
    icon: 'icon-[lucide--square-terminal]',
    steps: [
      step('claudeCodeMarketplace', {
        copy: {
          value: '/plugin marketplace add Comfy-Org/comfy-skills',
          labelKey: 'mcpSettings.copyMarketplaceCommand',
          action: 'copy_add_marketplace',
        },
      }),
      step('claudeCodeInstall', {
        copy: {
          value: `/plugin install ${CLOUD_SERVER}@comfy-skills`,
          labelKey: 'mcpSettings.copyInstallCommand',
          action: 'copy_install_plugin',
        },
      }),
      step('claudeCodeMcp'),
      step('claudeCodeSignIn'),
    ],
    disconnect: {
      key: 'mcpSettings.disconnect.claudeCode',
      copy: {
        value: `claude plugin uninstall ${CLOUD_SERVER}@comfy-skills`,
        labelKey: 'mcpSettings.copyCommand',
        action: 'copy_disconnect_command',
      },
    },
  },
  {
    id: 'other',
    telemetryId: 'other',
    icon: 'icon-[lucide--plug]',
    steps: [
      step('otherFind'),
      step('pasteServerUrl', { copy: ADDRESS }),
      step('otherSignIn', { link: CREATE_API_KEY }),
    ],
    disconnect: { key: 'mcpSettings.disconnect.other' },
  },
]
