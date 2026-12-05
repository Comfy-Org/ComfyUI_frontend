import type { Page } from '@playwright/test'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

import { agentConsentTelemetryTest } from '@e2e/fixtures/agentConsentTelemetryFixture'
import { WEB_SESSION } from '@e2e/fixtures/data/webSession'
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
  /** The account each workspace-list read was made for while held. */
  readonly heldWorkspaceListReads: Account[]
  /** The account each session read was answered for. */
  readonly sessionReads: Account[]
  holdWorkspaceList: () => void
  releaseWorkspaceList: () => void
  /**
   * Signs `next` in from another tab: the other tab replaces the Firebase user
   * saved in local storage and the shared session cookie. This tab switches
   * accounts directly, never signed out in between.
   */
  signInInAnotherTab: (next: SwitchedAccount) => Promise<void>
}

/** Opens a same-origin blank page, runs `write` there, and closes it. */
async function inAnotherTab(
  page: Page,
  write: (otherTab: Page) => Promise<void>
): Promise<void> {
  const otherTab = await page.context().newPage()
  const otherTabUrl = `${new URL(page.url()).origin}/__other-agent-tab`
  await otherTab.route(otherTabUrl, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' })
  )
  await otherTab.goto(otherTabUrl)
  await write(otherTab)
  await otherTab.close()
}

/** Writes what closing the Agent panel writes in another tab. */
export async function closePanelInAnotherTab(page: Page): Promise<void> {
  await inAnotherTab(page, (otherTab) =>
    otherTab.evaluate(() => {
      localStorage.setItem('Comfy.AgentPanel.open', 'false')
      localStorage.setItem(
        'Comfy.AgentPanel.autoOpenEnded',
        crypto.randomUUID()
      )
    })
  )
}

/**
 * The account the page boots with has accepted the Agent. Accounts A and B,
 * signed in later from another tab, have not.
 */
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
          })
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
          })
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
            }),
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
        }
      })
      releaseWorkspaceList()
    },
    { auto: true }
  ]
})
