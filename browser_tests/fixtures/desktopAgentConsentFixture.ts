import type { ComfyDesktop2AuthState } from '@comfyorg/comfyui-desktop-bridge-types'
import type { ElectronAPI } from '@comfyorg/comfyui-electron-types'
import { agentConsentTest } from '@e2e/fixtures/agentConsentFixture'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { mockWorkspace, workspace } from '@e2e/fixtures/utils/workspaceMocks'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { mergeTests } from '@playwright/test'

import type { DesktopHostAuthBridge } from '@/platform/auth/desktopHost/desktopHostAuthBridge'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

declare global {
  interface Window {
    __desktopConsentSignIn: () => Promise<ComfyDesktop2AuthState>
    __desktopConsentAuthState: () => Promise<ComfyDesktop2AuthState>
    __desktopAutoOpenAgentAsks: number
  }
}

/** Desktop agent storage is scoped to the signed-in account and the workspace. */
export const DESKTOP_AGENT_COACH_SEEN_KEY =
  StorageKeys.agentOnboarded(agentStorageScope())

const SIGNED_IN: ComfyDesktop2AuthState = {
  status: 'signed_in',
  userId: 'test-user-e2e',
  workspaceId: 'ws-personal',
}

class DesktopConsentSignIn {
  requests = 0
  state: ComfyDesktop2AuthState
  readonly consentAuthorizationHeaders: string[] = []
  private resolve: (state: ComfyDesktop2AuthState) => void = () => {}
  private readonly result = new Promise<ComfyDesktop2AuthState>((resolve) => {
    this.resolve = resolve
  })

  constructor(signedIn: boolean) {
    this.state = signedIn ? SIGNED_IN : { status: 'signed_out' }
  }

  request(): Promise<ComfyDesktop2AuthState> {
    this.requests++
    return this.result
  }

  finishInBrowser(): void {
    this.state = SIGNED_IN
  }

  complete(): void {
    this.finishInBrowser()
    this.resolve(this.state)
  }
}

export const desktopAgentConsentTest = mergeTests(
  agentConsentTest,
  webSocketFixture,
).extend<{
  desktopConsentSignIn: DesktopConsentSignIn
  desktopSignedIn: boolean
  desktopWorkspaceToken: string | null
  desktopPartnerNodeToken: string | null | undefined
  desktopAutoOpenAgent: boolean | null
}>({
  desktopSignedIn: [false, { option: true }],
  desktopConsentSignIn: async ({ desktopSignedIn }, use) => {
    await use(new DesktopConsentSignIn(desktopSignedIn))
  },
  desktopWorkspaceToken: ['mock-workspace-token', { option: true }],
  desktopPartnerNodeToken: [undefined, { option: true }],
  desktopAutoOpenAgent: [true, { option: true }],
  page: async (
    {
      page,
      desktopConsentSignIn,
      desktopWorkspaceToken,
      desktopPartnerNodeToken,
      desktopAutoOpenAgent,
    },
    use,
  ) => {
    await mockWorkspace(page, workspace('personal', 'owner'), [])
    await page.exposeFunction('__desktopConsentSignIn', () =>
      desktopConsentSignIn.request(),
    )
    await page.exposeFunction(
      '__desktopConsentAuthState',
      () => desktopConsentSignIn.state,
    )
    await page.addInitScript(
      ({ workspaceToken, partnerNodeToken, autoOpenAgent }) => {
        let state: ComfyDesktop2AuthState | undefined
        const listeners = new Set<(next: ComfyDesktop2AuthState) => void>()
        const push = (next: ComfyDesktop2AuthState) => {
          state = next
          listeners.forEach((listener) => listener(next))
          return next
        }
        const electronAPI = {
          getElectronVersion: async () => '1.0.0',
          getComfyUIVersion: () => '0.0.0',
          getPlatform: () => 'win32',
          changeTheme: () => {},
        } satisfies Partial<ElectronAPI>
        const auth = {
          getState: async () =>
            (state ??= await window.__desktopConsentAuthState()),
          getWorkspaceToken: async (
            workspaceId: string,
            options?: { rejectedToken?: string },
          ) =>
            state?.status === 'signed_in' && state.workspaceId === workspaceId
              ? workspaceToken !== null &&
                options?.rejectedToken === workspaceToken
                ? `${workspaceToken}-renewed`
                : workspaceToken
              : null,
          requestSignIn: async () =>
            push(await window.__desktopConsentSignIn()),
          signOut: async () => push({ status: 'signed_out' }),
          onChanged: (listener: (next: ComfyDesktop2AuthState) => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
          ...(partnerNodeToken === undefined
            ? {}
            : {
                getPartnerNodeToken: async (workspaceId: string) =>
                  state?.status === 'signed_in' &&
                  state.workspaceId === workspaceId
                    ? partnerNodeToken
                    : null,
              }),
        } satisfies DesktopHostAuthBridge
        const shouldAutoOpenAgent =
          autoOpenAgent === null ? undefined : () => autoOpenAgent
        Object.assign(window, {
          electronAPI,
          __desktopAutoOpenAgentAsks: 0,
          __comfyDesktop2: {
            isRemote: () => false,
            get shouldAutoOpenAgent() {
              window.__desktopAutoOpenAgentAsks++
              return shouldAutoOpenAgent
            },
            Auth: auth,
          },
        })
      },
      {
        workspaceToken: desktopWorkspaceToken,
        partnerNodeToken: desktopPartnerNodeToken,
        autoOpenAgent: desktopAutoOpenAgent,
      },
    )
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        new URL(request.url()).pathname.endsWith('/api/global-settings')
      ) {
        desktopConsentSignIn.consentAuthorizationHeaders.push(
          request.headers()['authorization'] ?? '',
        )
      }
    })
    await use(page)
  },
})
