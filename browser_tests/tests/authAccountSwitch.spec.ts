import { expect } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type { WorkspaceTokenResponse } from '@/platform/auth/workspace/workspaceAuthStore'

import type { Page, Request } from '@playwright/test'
import type {
  CreateSessionResponse,
  DeleteSessionResponse,
  WebSessionResponse,
} from '@comfyorg/ingest-types'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { CurrentUserPopover } from '@e2e/fixtures/components/CurrentUserPopover'
import { AssetsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import {
  CLOUD_REMOTE_CONFIG,
  DEFAULT_TEAM_MEMBERS,
  TEAM_WORKSPACE,
} from '@e2e/fixtures/data/cloudWorkspace'
import { NO_WEB_SESSION, WEB_SESSION } from '@e2e/fixtures/data/webSession'
import { AssetsHelper } from '@e2e/fixtures/helpers/AssetsHelper'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { member } from '@e2e/fixtures/utils/workspaceMocks'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL ?? 'http://localhost:8188'

const ACCOUNT_A = {
  id: 'a',
  uid: 'test-user-e2e',
  email: 'e2e@test.comfy.org',
  displayName: 'E2E Test User',
  idToken: 'mock-firebase-id-token',
  refreshToken: 'mock-refresh-token',
} as const

const ACCOUNT_B = {
  id: 'b',
  uid: 'test-user-b',
  email: 'account-b@test.comfy.org',
  displayName: 'Account B',
  idToken: 'firebase-id-token-b',
  refreshToken: 'firebase-refresh-token-b',
} as const

type MockAccount = typeof ACCOUNT_A | typeof ACCOUNT_B

interface FirebasePasswordSignInResponse {
  kind: 'identitytoolkit#VerifyPasswordResponse'
  localId: string
  email: string
  displayName: string
  idToken: string
  registered: boolean
  refreshToken: string
  expiresIn: string
}

interface FirebaseLookupResponse {
  kind: 'identitytoolkit#GetAccountInfoResponse'
  users: Array<{
    localId: string
    email: string
    displayName: string
    emailVerified: boolean
    providerUserInfo: Array<{
      providerId: string
      rawId: string
      email: string
      displayName: string
    }>
    validSince: string
    lastLoginAt: string
    createdAt: string
  }>
}

interface FirebaseSecureTokenResponse {
  access_token: string
  expires_in: string
  token_type: 'Bearer'
  refresh_token: string
  id_token: string
  user_id: string
  project_id: string
}

function accountForToken(token: string | null): MockAccount {
  if (
    token?.includes(ACCOUNT_B.idToken) ||
    token?.includes(ACCOUNT_B.refreshToken)
  ) {
    return ACCOUNT_B
  }
  if (
    token?.includes(ACCOUNT_A.idToken) ||
    token?.includes(ACCOUNT_A.refreshToken)
  ) {
    return ACCOUNT_A
  }
  throw new Error(`Unexpected account token: ${token ?? 'missing'}`)
}

const SESSION_COOKIE = 'mock-cloud-session'

async function cookieAccount(
  request: Request,
): Promise<MockAccount | undefined> {
  const cookie = await request.headerValue('cookie')
  if (cookie?.includes(`${SESSION_COOKIE}=${ACCOUNT_B.id}`)) return ACCOUNT_B
  if (cookie?.includes(`${SESSION_COOKIE}=${ACCOUNT_A.id}`)) return ACCOUNT_A
  return undefined
}

async function requestAccount(request: Request): Promise<MockAccount> {
  const authorization = await request.headerValue('authorization')
  if (authorization) return accountForToken(authorization)
  return (await cookieAccount(request)) ?? accountForToken(null)
}

function webSessionFor(account: MockAccount): WebSessionResponse {
  return {
    ...WEB_SESSION,
    user: { ...WEB_SESSION.user, id: account.uid, email: account.email },
  }
}

function firebaseLookupResponse(account: MockAccount): FirebaseLookupResponse {
  return {
    kind: 'identitytoolkit#GetAccountInfoResponse',
    users: [
      {
        localId: account.uid,
        email: account.email,
        displayName: account.displayName,
        emailVerified: true,
        providerUserInfo: [
          {
            providerId: 'password',
            rawId: account.uid,
            email: account.email,
            displayName: account.displayName,
          },
        ],
        validSince: '0',
        lastLoginAt: String(Date.now()),
        createdAt: String(Date.now()),
      },
    ],
  }
}

test.describe('Cloud account switch', { tag: '@cloud' }, () => {
  test('keeps the workspace token and session cookie on the switched account', async ({
    page,
  }) => {
    test.setTimeout(60_000)

    await new CloudWorkspaceMockHelper(page).setup([
      ...DEFAULT_TEAM_MEMBERS,
      member({
        id: ACCOUNT_B.uid,
        name: ACCOUNT_B.displayName,
        email: ACCOUNT_B.email,
        role: 'member',
      }),
    ])

    await page.unroute('**/api/features')
    await page.unroute('**/api/auth/token')
    await page.unroute('**/api/auth/session')
    await page.unroute('**/identitytoolkit.googleapis.com/**')
    await page.unroute('**/securetoken.googleapis.com/**')

    const features = {
      ...CLOUD_REMOTE_CONFIG,
      onboarding_survey_enabled: false,
    } satisfies RemoteConfig

    await page.route('**/api/features', (route) =>
      route.fulfill({ json: features }),
    )

    await page.route('**/identitytoolkit.googleapis.com/**', async (route) => {
      const request = route.request()
      if (request.url().includes('accounts:signInWithPassword')) {
        const response = {
          kind: 'identitytoolkit#VerifyPasswordResponse',
          localId: ACCOUNT_B.uid,
          email: ACCOUNT_B.email,
          displayName: ACCOUNT_B.displayName,
          idToken: ACCOUNT_B.idToken,
          registered: true,
          refreshToken: ACCOUNT_B.refreshToken,
          expiresIn: '3600',
        } satisfies FirebasePasswordSignInResponse
        await route.fulfill({
          json: response,
        })
        return
      }

      const body = request.postDataJSON() as { idToken?: string }
      await route.fulfill({
        json: firebaseLookupResponse(accountForToken(body.idToken ?? null)),
      })
    })

    await page.route('**/securetoken.googleapis.com/**', async (route) => {
      const refreshToken = new URLSearchParams(
        route.request().postData() ?? '',
      ).get('refresh_token')
      const account = accountForToken(refreshToken)
      const response = {
        access_token: account.idToken,
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: account.refreshToken,
        id_token: account.idToken,
        user_id: account.uid,
        project_id: 'dreamboothy-dev',
      } satisfies FirebaseSecureTokenResponse
      await route.fulfill({
        json: response,
      })
    })

    const credentialEvents: string[] = []
    const workspaceMintOwners: string[] = []
    await page.route('**/api/auth/token', async (route) => {
      const account = await requestAccount(route.request())
      workspaceMintOwners.push(account.id)
      credentialEvents.push(`workspace:${account.id}`)
      const response = {
        token: `workspace-jwt-${account.id}`,
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        user_id: 'uid-1',
        workspace: {
          id: TEAM_WORKSPACE.id,
          name: TEAM_WORKSPACE.name,
          type: TEAM_WORKSPACE.type,
        },
        role: account === ACCOUNT_A ? 'owner' : 'member',
        permissions: [],
      } satisfies WorkspaceTokenResponse
      await route.fulfill({ json: response })
    })

    const sessionOwners: string[] = []
    await page.route('**/api/auth/session', async (route) => {
      const request = route.request()
      if (request.method() === 'POST') {
        const account = accountForToken(
          await request.headerValue('authorization'),
        )
        sessionOwners.push(account.id)
        credentialEvents.push(`session:${account.id}`)
        await route.fulfill({
          headers: {
            'set-cookie': `${SESSION_COOKIE}=${account.id}; Path=/; HttpOnly; SameSite=Lax`,
          },
          json: { success: true } satisfies CreateSessionResponse,
        })
        return
      }
      if (request.method() === 'DELETE') {
        await route.fulfill({
          headers: { 'set-cookie': `${SESSION_COOKIE}=; Path=/; Max-Age=0` },
          json: { success: true } satisfies DeleteSessionResponse,
        })
        return
      }
      const account = await cookieAccount(request)
      await route.fulfill(
        account
          ? { json: webSessionFor(account) }
          : { status: 401, json: NO_WEB_SESSION },
      )
    })

    await page.route('**/customers', (route) =>
      route.fulfill({ status: 201, json: { id: 'test-customer-id' } }),
    )

    const assets = new AssetsHelper(page)
    await assets.mockCloudAssets({
      assets: [
        {
          id: 'account-switch-job',
          name: 'account-switch.webp',
          mime_type: 'image/webp',
          tags: ['output'],
          can_modify: true,
          preview_url: '/api/view?filename=account-switch.webp&type=output',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
      total: 1,
      has_more: false,
    })

    let assetsOwner: string | null = null
    await page.route(/\/api\/assets(?:\?.*)?$/, async (route) => {
      assetsOwner = (await requestAccount(route.request())).id
      await route.fallback()
    })

    let viewCookie: string | null = null
    let viewStatus: number | null = null
    await page.route('**/api/view?*', async (route) => {
      viewCookie = await route.request().headerValue('cookie')
      const cookieOwner = viewCookie?.includes(
        `${SESSION_COOKIE}=${ACCOUNT_B.id}`,
      )
        ? ACCOUNT_B.id
        : ACCOUNT_A.id

      if (assetsOwner !== cookieOwner) {
        viewStatus = 404
        await route.fulfill({
          status: 404,
          json: { code: 'FILE_NOT_FOUND' },
        })
        return
      }

      viewStatus = 200
      await route.fulfill({
        status: 200,
        contentType: 'image/webp',
        path: assetPath('image32x32.webp'),
      })
    })

    await test.step('Establish account A credentials', async () => {
      await page.goto(APP_URL, { waitUntil: 'domcontentloaded' })
      await expect
        .poll(() => workspaceMintOwners, { timeout: 15_000 })
        .toContain(ACCOUNT_A.id)
      await expect
        .poll(() => sessionOwners, { timeout: 15_000 })
        .toContain(ACCOUNT_A.id)
    })

    await test.step('Switch to account B', async () => {
      await page.evaluate(() => {
        sessionStorage.setItem(
          'e2e-account-switch-route',
          '/cloud/login?switchAccount=true',
        )
      })
      await page.addInitScript(() => {
        function applyTargetRoute() {
          const targetRoute = sessionStorage.getItem('e2e-account-switch-route')
          if (!targetRoute) return
          sessionStorage.removeItem('e2e-account-switch-route')
          window.history.replaceState(null, '', targetRoute)
        }

        if (document.readyState === 'loading') {
          document.addEventListener('readystatechange', applyTargetRoute, {
            once: true,
          })
          return
        }
        applyTargetRoute()
      })
      await page.goto(APP_URL, { waitUntil: 'domcontentloaded' })
      await expect(page).toHaveURL(/\/cloud\/login\?switchAccount=true$/)
      await page.getByRole('button', { name: 'Use email instead' }).click()
      await page.getByLabel('Email').fill(ACCOUNT_B.email)
      await page
        .getByRole('textbox', { name: 'Password', exact: true })
        .fill('password')
      await page.getByRole('button', { name: 'Sign in' }).click()

      const popover = new CurrentUserPopover(page)
      await expect(popover.trigger).toBeVisible()
      await popover.open()
      await expect(
        popover.root.getByText(ACCOUNT_B.email, { exact: true }),
      ).toBeVisible()
      await popover.close()
      await expect
        .poll(() => workspaceMintOwners, { timeout: 15_000 })
        .toContain(ACCOUNT_B.id)
      await expect
        .poll(() => sessionOwners, { timeout: 15_000 })
        .toContain(ACCOUNT_B.id)
      const firstAccountBCredential = credentialEvents.findIndex((event) =>
        event.endsWith(`:${ACCOUNT_B.id}`),
      )
      expect(
        credentialEvents
          .slice(firstAccountBCredential)
          .filter((event) => !event.endsWith(`:${ACCOUNT_B.id}`)),
        'no account A credential is issued once account B signs in',
      ).toEqual([])
    })

    await test.step('Load an asset with account B credentials', async () => {
      await new AssetsSidebarTab(page).open()
      const card = page.locator('[data-asset-id="account-switch-job"]')
      const image = card.getByRole('img', { name: 'account-switch.webp' })

      await expect(card).toBeVisible()
      await expect(image).toBeVisible()
      await expect
        .poll(() =>
          image.evaluate((element: HTMLImageElement) => element.naturalWidth),
        )
        .toBeGreaterThan(0)
      expect(assetsOwner).toBe(ACCOUNT_B.id)
      expect(viewCookie).toContain(`${SESSION_COOKIE}=${ACCOUNT_B.id}`)
      expect(viewStatus).toBe(200)
    })
  })
})

async function bootSignedIn(page: Page): Promise<void> {
  await new CloudWorkspaceMockHelper(page).setup()
  await page.goto(APP_URL)
  await page.waitForFunction(() => !!window.app?.extensionManager, null, {
    timeout: 45_000,
  })
  await expect(page.getByTestId(TestIds.user.currentUserButton)).toBeVisible({
    timeout: 15_000,
  })
}

// Sign-out navigates to the cloud SPA's /cloud/login, which 404s on this
// static test backend, so the navigation is fulfilled with an empty page.
async function clickLogout(page: Page): Promise<void> {
  await page.route('**/cloud/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body></body></html>',
    }),
  )
  await page.getByTestId(TestIds.user.currentUserButton).click()
  await page.getByTestId('logout-menu-item').click()
}

async function expectSignedOut(page: Page, message: string): Promise<void> {
  await expect(async () => {
    expect(page.isClosed(), 'a torn-down page must fail this check').toBe(false)
    const url = page.url()
    expect(url.startsWith(APP_URL), `page is at "${url}": ${message}`).toBe(
      true,
    )
    const atLogin = url.includes('/cloud/login')
    const loginButtonVisible = await page
      .getByTestId(TestIds.topbar.loginButton)
      .isVisible()
    const userButtonGone = !(await page
      .getByTestId(TestIds.user.currentUserButton)
      .isVisible())
    expect(atLogin || loginButtonVisible || userButtonGone, message).toBe(true)
  }).toPass({ timeout: 60_000 })
}

// Two pages in one context share Firebase's persistence, so a sign-out in
// one tab must reach the other through the SDK and the app's reaction to it.
test.describe('Cloud cross-tab sign-out', { tag: '@cloud' }, () => {
  test('signing out in one tab signs out its sibling', async ({ browser }) => {
    test.setTimeout(150_000)
    const context = await browser.newContext()
    const pageA = await context.newPage()
    const pageB = await context.newPage()
    await bootSignedIn(pageA)
    await bootSignedIn(pageB)

    await clickLogout(pageA)

    await expectSignedOut(pageA, 'the signing-out tab must land signed out')
    await expectSignedOut(
      pageB,
      'the sibling tab must not keep a working session after a sign-out elsewhere',
    )
    await context.close()
  })
})
