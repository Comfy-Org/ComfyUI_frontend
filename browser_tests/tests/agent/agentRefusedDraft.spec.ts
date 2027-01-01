import { agentConsentAccountSwitchTest as base } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import type { Route } from '@playwright/test'
import { expect } from '@playwright/test'

import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

// https://linear.app/comfyorg/issue/PM-2905
const promptText = 'Make a paper lighthouse'
const ACCOUNT_B_COACH_SEEN_KEY = StorageKeys.agentOnboarded(
  agentStorageScope('personal', 'test-user-b'),
)

const test = base.extend<{
  refusal: {
    retry: () => Promise<void>
    expectStopped: () => Promise<void>
    expectNoResend: (newPrompt?: string) => Promise<void>
  }
}>({
  refusal: async ({ page, comfyPage, agentPanel }, use) => {
    // Run pending timers through the retry window before checking for duplicate sends.
    async function settle() {
      await page.clock.runFor(2000)
    }

    let manual = false
    let posts = 0
    const bodies: string[] = []
    await page.route('**/api/agent/threads/*/messages', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      posts++
      bodies.push(route.request().postData() ?? '')
      if (manual)
        return route.fulfill({
          status: 202,
          json: {
            thread_id: route.request().url().split('/').at(-2),
            message_id: 'restored',
          },
        })
      return route.fulfill({
        status: 402,
        json: {
          error: {
            type: 'PAYMENT_REQUIRED',
            reason: 'no_funds',
            message: 'Add credits to continue.',
          },
        },
      })
    })
    await comfyPage.featureFlags.setServerFlagsPersistent({
      agent: { state: 'ready' },
    })
    await agentPanel.open(30000)
    await page.clock.install()
    await agentPanel.sendMessage(promptText)
    async function expectStopped() {
      await expect(agentPanel.userMessageBubbles).toHaveText([promptText])
      await expect(agentPanel.retryPendingButton).toBeEnabled()
      await settle()
      expect(posts).toBe(1)
    }
    await expectStopped()
    async function retry() {
      await expectStopped()
      manual = true
      await agentPanel.retryPendingButton.click()
      await expect(agentPanel.pendingSendError).toHaveCount(0)
      await expect.poll(() => posts).toBe(2)
      await settle()
      expect(posts).toBe(2)
      for (const body of bodies) expect(body).toContain(promptText)
    }
    await use({
      retry,
      expectStopped,
      expectNoResend: async (newPrompt) => {
        await settle()
        expect(posts).toBe(newPrompt ? 2 : 1)
        if (newPrompt) {
          expect(bodies[1]).toContain(newPrompt)
          expect(bodies[1]).not.toContain(promptText)
        }
      },
    })
  },
})

test.describe(
  'Credit-refused Agent messages',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ agentConsentWebSession: true })
    // Each retry window runs every pending timer, including canvas animation frames.
    test.slow()

    test.describe('interrupted balance refresh without reload', () => {
      test('only retries manually', async ({
        refusal,
        page,
        comfyPage,
        agentPanel,
      }) => {
        const menu = comfyPage.currentUserPopover
        const endpoint = '**/api/billing/balance'
        let release!: () => void
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        let restored = false
        async function refresh(route: Route) {
          if (route.request().method() !== 'GET') return route.abort()
          if (!restored) {
            await held
            return route.fulfill({
              // A 503 would let Axios retry into the next menu opening.
              status: 500,
              json: { message: 'Unavailable' },
            })
          }
          return route.fulfill({
            json: {
              amount_micros: 100,
              effective_balance_micros: 100,
              currency: 'usd',
            },
          })
        }
        await page.route(endpoint, refresh)
        const request = page.waitForRequest(endpoint, { timeout: 10000 })
        const failure = page.waitForResponse(endpoint, { timeout: 15000 })
        try {
          await menu.open()
          await request
          await refusal.expectStopped()
        } finally {
          release()
        }
        expect((await failure).status()).toBe(500)
        await menu.close()
        await refusal.expectStopped()
        restored = true
        const success = page.waitForResponse(endpoint, { timeout: 10000 })
        await menu.open()
        expect((await success).status()).toBe(200)
        await expect(menu.root.getByTestId('credits-balance')).toHaveText('211')
        await menu.close()
        await refusal.expectStopped()
        await page.unroute(endpoint, refresh)
        await refusal.retry()
        await expect(agentPanel.retryPendingButton).toHaveCount(0)
      })

      test('keeps the refusal private on switch', async ({
        refusal,
        page,
        comfyPage,
        agentPanel,
        accountSwitch,
      }) => {
        const menu = comfyPage.currentUserPopover
        await page.evaluate(
          (key) => localStorage.setItem(key, 'true'),
          ACCOUNT_B_COACH_SEEN_KEY,
        )
        const endpoint = '**/api/billing/balance'
        let release!: () => void
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        await page.route(
          endpoint,
          async (route) => {
            await held
            await route.fulfill({
              json: {
                amount_micros: 200,
                effective_balance_micros: 200,
                currency: 'usd',
              },
            })
          },
          { times: 1 },
        )
        async function expectPrivate() {
          await expect(agentPanel.composer).toHaveText('')
          await expect(agentPanel.root).not.toContainText(promptText)
          await expect(agentPanel.retryPendingButton).toHaveCount(0)
          await refusal.expectNoResend()
        }
        const request = page.waitForRequest(endpoint)
        try {
          await menu.open()
          const oldRequest = await request
          await menu.close()
          await refusal.expectStopped()
          // A is still held. Wait for B's refresh before trusting the displayed zero.
          const nextBalance = page.waitForResponse(
            (response) =>
              response.request() !== oldRequest &&
              new URL(response.url()).pathname === '/api/billing/balance',
          )
          await accountSwitch.signInInAnotherTab('B')
          await expect(agentPanel.consentDialog).toBeVisible()
          await agentPanel.consentAcceptButton.click()
          await expect(agentPanel.consentDialog).toHaveCount(0)
          await menu.open()
          await expect(
            menu.root.getByText('account-b@test.comfy.org'),
          ).toBeVisible()
          expect((await nextBalance).status()).toBe(200)
          await expect(menu.root.getByTestId('credits-balance')).toHaveText('0')
          await expectPrivate()
        } finally {
          release()
        }
        const response = await (await request).response()
        expect(response?.status()).toBe(200)
        await response?.finished()
        // Keep B's menu mounted so another refresh cannot mask a stale write.
        await refusal.expectNoResend()
        await expect(menu.root.getByTestId('credits-balance')).toHaveText('0')
        await menu.close()
        await agentPanel.open()
        await expectPrivate()

        const newPrompt = 'Draw a blue sailboat'
        await agentPanel.sendMessage(newPrompt)
        await expect(agentPanel.userMessageBubbles).toHaveText([newPrompt])
        await expect(agentPanel.retryPendingButton).toBeEnabled()
        await expect(agentPanel.root).not.toContainText(promptText)
        await refusal.expectNoResend(newPrompt)
      })
    })
  },
)
