import { agentConsentAccountSwitchTest as base } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

// https://linear.app/comfyorg/issue/PM-2905
const promptText = 'Make a paper lighthouse'
const ACCOUNT_B_COACH_SEEN_KEY =
  'Comfy.AgentPanel.onboarded.test-user-b.ws-personal'

const test = base.extend<{
  refusal: {
    retry: () => Promise<void>
    expectStopped: () => Promise<void>
    expectNoResend: (newPrompt?: string) => void
  }
}>({
  refusal: async ({ page, comfyPage, agentPanel }, use) => {
    await page.route(
      `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
      (route) =>
        route.fulfill(
          jsonRoute({
            key: AGENT_CONSENT_SETTING_ID,
            value: true,
            updated_at: '2026-09-09T00:00:00Z',
          }),
        ),
    )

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
    await agentPanel.open()
    await agentPanel.sendMessage(promptText)
    async function expectStopped() {
      await expect(agentPanel.userMessageBubbles).toHaveText([promptText])
      await expect(agentPanel.retryPendingButton).toBeEnabled()
      expect(posts).toBe(1)
    }
    await expectStopped()
    async function retry() {
      await expectStopped()
      manual = true
      await agentPanel.retryPendingButton.click()
      await expect(agentPanel.pendingSendError).toHaveCount(0)
      await expect.poll(() => posts).toBe(2)
      for (const body of bodies) expect(body).toContain(promptText)
    }
    await use({
      retry,
      expectStopped,
      expectNoResend: (newPrompt) => {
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

    test.describe('interrupted balance refresh without reload', () => {
      test.beforeEach(async ({ refusal, page, comfyPage }) => {
        const menu = comfyPage.currentUserPopover
        const endpoint = '**/api/billing/balance'
        let release!: () => void
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        let restored = false
        await page.route(endpoint, async (route) => {
          if (route.request().method() !== 'GET') return route.abort()
          if (!restored) {
            await held
            return route.fulfill({
              status: 503,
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
        })
        const request = page.waitForRequest(endpoint, { timeout: 10000 })
        const failure = page.waitForResponse(endpoint, { timeout: 15000 })
        try {
          await menu.open()
          await request
          await refusal.expectStopped()
        } finally {
          release()
        }
        expect((await failure).status()).toBe(503)
        await menu.close()
        await refusal.expectStopped()
        restored = true
        const success = page.waitForResponse(endpoint, { timeout: 10000 })
        await menu.open()
        expect((await success).status()).toBe(200)
        await expect(menu.root.getByTestId('credits-balance')).toHaveText('211')
        await menu.close()
        await refusal.expectStopped()
        await page.unroute(endpoint)
      })

      test('only retries manually', async ({ refusal, agentPanel }) => {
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
          refusal.expectNoResend()
        }
        const request = page.waitForRequest(endpoint)
        try {
          await menu.open()
          await request
          await menu.close()
          await refusal.expectStopped()
          await accountSwitch.signInInAnotherTab('B')
          await menu.open()
          await expect(
            menu.root.getByText('account-b@test.comfy.org'),
          ).toBeVisible()
          await menu.close()
          await agentPanel.open()
          await expectPrivate()
        } finally {
          release()
        }
        const response = await (await request).response()
        expect(response?.status()).toBe(200)
        await response?.finished()
        await expectPrivate()

        const newPrompt = 'Draw a blue sailboat'
        await agentPanel.sendMessage(newPrompt)
        await expect(agentPanel.userMessageBubbles).toHaveText([newPrompt])
        await expect(agentPanel.retryPendingButton).toBeEnabled()
        await expect(agentPanel.root).not.toContainText(promptText)
        refusal.expectNoResend(newPrompt)
      })
    })
  },
)
