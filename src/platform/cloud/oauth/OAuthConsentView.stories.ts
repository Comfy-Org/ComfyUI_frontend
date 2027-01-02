import type { Meta, StoryObj } from '@storybook/vue3-vite'

import type { OAuthConsentChallenge } from '@/platform/cloud/oauth/oauthApi'
import OAuthConsentView from '@/platform/cloud/oauth/OAuthConsentView.vue'

const baseChallenge: OAuthConsentChallenge = {
  oauth_request_id: '550e8400-e29b-41d4-a716-446655440000',
  csrf_token: 'preview-csrf-token',
  client_display_name: 'Comfy Desktop',
  client_provenance: 'first_party',
  resource_display_name: 'Comfy Cloud',
  redirect_uri: 'http://127.0.0.1:50632/cb',
  scopes: ['comfy-mcp:tools:read', 'comfy-mcp:tools:call'],
  workspaces: [
    {
      id: 'personal-workspace',
      name: 'Personal Workspace',
      type: 'personal',
      role: 'owner',
    },
    {
      id: 'team-workspace',
      name: 'Comfy Team',
      type: 'team',
      role: 'member',
    },
  ],
}

const meta: Meta<typeof OAuthConsentView> = {
  title: 'Cloud/OAuth/Consent',
  component: OAuthConsentView,
  decorators: [
    () => ({
      template:
        '<div class="relative min-h-screen bg-primary-comfy-ink font-sans text-primary-comfy-canvas"><i class="absolute top-6 left-6 icon-[comfy--comfy-logo] aspect-173/48 h-5 w-auto text-brand-yellow md:h-6" aria-hidden="true" /><story /></div>',
    }),
  ],
}
export default meta
type Story = StoryObj<typeof meta>

export const TwoWorkspaces: Story = {
  args: { initialChallenge: baseChallenge },
}

export const SingleWorkspace: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      workspaces: [baseChallenge.workspaces[0]],
    },
  },
}

export const ManyWorkspaces: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      workspaces: [
        baseChallenge.workspaces[0],
        baseChallenge.workspaces[1],
        {
          id: 'design-team',
          name: 'Design Studio',
          type: 'team',
          role: 'owner',
        },
        {
          id: 'agency-team',
          name: 'Agency Workspace',
          type: 'team',
          role: 'member',
        },
      ],
    },
  },
}

export const NoWorkspaces: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      workspaces: [],
    },
  },
}

export const UnknownScope: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      scopes: [...baseChallenge.scopes, 'comfy-mcp:billing:read'],
    },
  },
}

export const ComfyCli: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      client_display_name: 'Comfy CLI',
    },
  },
}

export const ComfyRouterForMac: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      client_display_name: 'Comfy Router for Mac',
      resource_display_name: 'Comfy Router',
      redirect_uri: 'org.comfy.router.mac://oauth-callback',
      scopes: ['comfy-router:models:read', 'comfy-router:models:invoke'],
    },
  },
}

export const RemoteWebClient: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      client_display_name: 'Claude',
      resource_display_name: 'Comfy Cloud MCP',
      client_application_type: 'web',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      scopes: ['comfy-mcp:tools:call'],
    },
  },
}

export const ComfyRouter: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      resource_display_name: 'Comfy Router',
      scopes: ['comfy-router:models:read', 'comfy-router:models:invoke'],
    },
  },
}

export const DynamicUnverified: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      client_display_name: 'ChatGPT Connector',
      client_provenance: 'dynamic',
      client_application_type: 'web',
      redirect_uri: 'https://chatgpt.com/connector/oauth/abc123',
    },
  },
}

export const VerifiedChatGpt: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      client_display_name: 'Comfy Cloud',
      client_provenance: 'dynamic',
      client_application_type: 'web',
      redirect_uri: 'https://chatgpt.com/connector/oauth/abc123',
      verified_client: { platform: 'chatgpt', display_name: 'ChatGPT' },
    },
  },
}

export const VerifiedClaude: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      client_display_name: 'Comfy Cloud',
      client_provenance: 'dynamic',
      client_application_type: 'web',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      verified_client: { platform: 'claude', display_name: 'Claude' },
    },
  },
}

export const VerifiedCursor: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      client_display_name: 'Comfy Cloud',
      client_provenance: 'dynamic',
      client_application_type: 'web',
      redirect_uri: 'https://www.cursor.com/agents/mcp/oauth/callback',
      verified_client: { platform: 'cursor', display_name: 'Cursor' },
    },
  },
}

export const SessionAccount: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      user_email: 'grace@example.com',
      user_display_name: 'Grace Hopper',
    },
  },
}

export const DesktopWorkspacePicker: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      scopes: [
        'comfy-cloud:user:read',
        'comfy-cloud:jobs:write',
        'comfy-cloud:workspace-token:mint',
        'comfy-cloud:billing:write',
        'comfy-cloud:web-session:mint',
      ],
      workspaces: [
        baseChallenge.workspaces[1],
        { id: 'studio', name: 'Design Studio', type: 'team', role: 'owner' },
      ],
    },
  },
}

export const DesktopAccountSignIn: Story = {
  args: {
    initialChallenge: {
      ...baseChallenge,
      scopes: ['comfy-cloud:user:read', 'comfy-cloud:workspace-token:mint'],
      user_email: 'ada@example.com',
      user_display_name: 'Ada Lovelace',
      account_sign_in: { workspace_id: 'personal-workspace' },
    },
  },
}
