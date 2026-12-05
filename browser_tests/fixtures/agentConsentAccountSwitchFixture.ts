import type {
  ErrorResponse,
  ExchangeTokenResponse,
  WebSessionResponse
} from '@comfyorg/ingest-types'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

import { agentConsentTelemetryTest } from '@e2e/fixtures/agentConsentTelemetryFixture'
import { WEB_SESSION } from '@e2e/fixtures/data/webSession'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const SWITCHED_ACCOUNTS = {
  A: {
    uid: 'test-user-a',
    email: 'account-a@test.comfy.org',
    displayName: 'Account A',
    idToken: 'firebase-id-token-a',
    refreshToken: 'firebase-refresh-token-a',
    workspaceToken: 'mock-workspace-token-account-a'
  },
  B: {
    uid: 'test-user-b',
    email: 'account-b@test.comfy.org',
    displayName: 'Account B',
    idToken: 'firebase-id-token-b',
    refreshToken: 'firebase-refresh-token-b',
    workspaceToken: 'mock-workspace-token-account-b'
  }
} as const

type SwitchedAccount = keyof typeof SWITCHED_ACCOUNTS
type Account = 'boot' | SwitchedAccount

interface AccountSwitch {
  readonly heldWorkspaceListReads: Account[]
  readonly sessionReads: Account[]
  holdWorkspaceList: () => void
  releaseWorkspaceList: () => void
  signInInAnotherTab: (next: SwitchedAccount) => Promise<void>
}

/** Boots with consent accepted and switches to accounts that have yet to consent. */
export const agentConsentAccountSwitchTest = agentConsentTelemetryTest.extend<{
  accountSwitch: AccountSwitch
}>({
  accountSwitch: [
    async ({ page }, use) => {
      let account: Account = 'boot'
      let holding = false
      let releaseWorkspaceList = () => {}
      const released = new Promise<void>((resolve) => {
        releaseWorkspaceList = resolve
      })
      const heldWorkspaceListReads: Account[] = []
      await page.route('**/api/workspaces', async (route) => {
        if (holding) {
          heldWorkspaceListReads.push(account)
          await released
        }
        await route.fallback()
      })
      const sessionReads: Account[] = []
      await page.route('**/api/auth/session', async (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        sessionReads.push(account)
        if (account === 'boot') return route.fallback()
        await route.fulfill(
          jsonRoute({
            ...WEB_SESSION,
            user: {
              ...WEB_SESSION.user,
              id: SWITCHED_ACCOUNTS[account].uid,
              email: SWITCHED_ACCOUNTS[account].email
            }
          } satisfies WebSessionResponse)
        )
      })
      await page.route('**/api/auth/token', async (route) => {
        if (account === 'boot') return route.fallback()
        await route.fulfill(
          jsonRoute({
            token: SWITCHED_ACCOUNTS[account].workspaceToken,
            expires_at: '2100-01-01T00:00:00.000Z',
            user_id: SWITCHED_ACCOUNTS[account].uid,
            workspace: {
              id: 'ws-personal',
              name: 'Personal',
              type: 'personal'
            },
            role: 'owner',
            permissions: ['owner:*']
          } satisfies ExchangeTokenResponse)
        )
      })
      await page.route(
        `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
        async (route) => {
          if (account === 'boot') return route.fallback()
          await route.fulfill({
            ...jsonRoute({
              code: 'NOT_FOUND',
              message: 'Setting is not set for this user and workspace'
            } satisfies ErrorResponse),
            status: 404
          })
        }
      )
      await page.route(
        '**/identitytoolkit.googleapis.com/**',
        async (route) => {
          const body = route.request().postData() ?? ''
          const owner = Object.values(SWITCHED_ACCOUNTS).find((a) =>
            body.includes(a.idToken)
          )
          if (!owner) return route.fallback()
          await route.fulfill(
            jsonRoute({
              kind: 'identitytoolkit#GetAccountInfoResponse',
              users: [
                {
                  localId: owner.uid,
                  email: owner.email,
                  displayName: owner.displayName,
                  emailVerified: true,
                  validSince: '0',
                  lastLoginAt: String(Date.now()),
                  createdAt: String(Date.now())
                }
              ]
            })
          )
        }
      )
      await page.route('**/securetoken.googleapis.com/**', async (route) => {
        const body = route.request().postData() ?? ''
        const owner = Object.values(SWITCHED_ACCOUNTS).find((a) =>
          body.includes(a.refreshToken)
        )
        if (!owner) return route.fallback()
        await route.fulfill(
          jsonRoute({
            access_token: owner.idToken,
            expires_in: '3600',
            token_type: 'Bearer',
            refresh_token: owner.refreshToken,
            id_token: owner.idToken,
            user_id: owner.uid,
            project_id: 'dreamboothy-dev'
          })
        )
      })
      await use({
        heldWorkspaceListReads,
        sessionReads,
        holdWorkspaceList: () => {
          holding = true
        },
        releaseWorkspaceList,
        signInInAnotherTab: async (next) => {
          account = next
          await inAnotherTab(page, (otherTab) =>
            otherTab.evaluate((user) => {
              const key = Object.keys(localStorage).find((k) =>
                k.startsWith('firebase:authUser:')
              )
              if (!key) throw new Error('No signed-in Firebase user to replace')
              const signedIn = JSON.parse(localStorage.getItem(key) ?? '{}')
              localStorage.setItem(
                key,
                JSON.stringify({
                  ...signedIn,
                  uid: user.uid,
                  email: user.email,
                  displayName: user.displayName,
                  providerData: [
                    {
                      providerId: 'password',
                      uid: user.email,
                      displayName: user.displayName,
                      email: user.email,
                      phoneNumber: null,
                      photoURL: null
                    }
                  ],
                  stsTokenManager: {
                    refreshToken: user.refreshToken,
                    accessToken: user.idToken,
                    expirationTime: Date.now() + 60 * 60 * 1000
                  }
                })
              )
            }, SWITCHED_ACCOUNTS[next])
          )
          await page.evaluate(() =>
            document.dispatchEvent(new Event('visibilitychange'))
          )
        }
      })
      releaseWorkspaceList()
    },
    { auto: true }
  ]
})
