import {
  SWITCHED_ACCOUNTS,
  agentConsentAccountSwitchTest as test,
} from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { ACCEPTED_AGENT_CONSENT } from '@e2e/fixtures/data/agentConsent'
import {
  NO_WEB_SESSION,
  WEB_SESSION_COOKIE,
} from '@e2e/fixtures/data/webSession'
import { settleConsentRead } from '@e2e/fixtures/utils/agentConsentRead'
import { deferred } from '@e2e/fixtures/utils/agentDeferred'
import {
  closePanelInAnotherTab,
  inAnotherTab,
} from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Page, Request, Route } from '@playwright/test'
import { expect } from '@playwright/test'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

test.describe(
  'Startup consent card after an account switch',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ agentConsentWebSession: true })

    test('still shows the card to an account that replaces the one a close was made for', async ({
      comfyPage,
      agentPanel,
      accountSwitch,
      consentTelemetry,
    }) => {
      const page = comfyPage.page

      await test.step('Account A signs in while its workspace is still loading', async () => {
        await expect(agentPanel.consentDialog).toHaveCount(0)
        await comfyPage.featureFlags.setServerFlagsPersistent({
          agent: { state: 'ready' },
        })
        accountSwitch.holdWorkspaceList()
        await accountSwitch.signInInAnotherTab('A')
        await comfyPage.currentUserPopover.open()
        await expect(
          comfyPage.currentUserPopover.root.getByText(
            'account-a@test.comfy.org',
            {
              exact: true,
            },
          ),
        ).toBeVisible()
        await comfyPage.currentUserPopover.close()
        await expect
          .poll(() => accountSwitch.heldWorkspaceListReads)
          .toContain('A')
      })

      await test.step('Another tab closes the Agent panel for account A', async () => {
        await closePanelInAnotherTab(page)
      })

      await test.step('Another tab signs in account B, replacing account A', async () => {
        await accountSwitch.signInInAnotherTab('B')
        await comfyPage.currentUserPopover.open()
        await expect(
          comfyPage.currentUserPopover.root.getByText(
            'account-b@test.comfy.org',
            {
              exact: true,
            },
          ),
        ).toBeVisible()
        await comfyPage.currentUserPopover.close()
        await comfyPage.featureFlags.setServerFlags({
          agent: { state: 'ready' },
        })
      })

      await test.step("Account B's workspace loads and B is offered the card", async () => {
        accountSwitch.releaseWorkspaceList()
        await expect(agentPanel.consentDialog).toBeVisible()
        expect(
          consentTelemetry
            .filter((e) => e.event === 'app:agent_consent_offer_exited')
            .map((e) => e.properties.exit),
        ).not.toContain('activation_window_complete')
      })
    })
  },
)

const sessionTest = test.extend<{
  switchSession: (
    next: keyof typeof SWITCHED_ACCOUNTS,
    options?: { offer?: boolean },
  ) => Promise<void>
  heldLookup: { route: Route; beginSwitch: () => () => void }
}>({
  heldLookup: async ({ comfyPage, accountSwitch, agentPanel }, use) => {
    let gate: ReturnType<typeof deferred<void>> | undefined
    const page = comfyPage.page
    const consentRoute = `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`
    const heldRead = deferred<Route>()

    await test.step('Account A signs in and its consent read is held', async () => {
      let pending = false
      await page.route(consentRoute, async (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        const cookie = await route.request().headerValue('cookie')
        const sessionA = `${WEB_SESSION_COOKIE.name}=${SWITCHED_ACCOUNTS.A.uid}`
        if (!pending && !cookie?.split('; ').includes(sessionA))
          return route.fulfill(jsonRoute(ACCEPTED_AGENT_CONSENT))
        if (pending) {
          await gate?.promise
          return route.fallback()
        }
        gate = deferred<void>()
        pending = true
        heldRead.resolve(route)
      })
      accountSwitch.holdWorkspaceList()
      await accountSwitch.signInInAnotherTab('A')
      await comfyPage.currentUserPopover.open()
      await expect(
        comfyPage.currentUserPopover.root.getByText('account-a@test.comfy.org'),
      ).toBeVisible()
      await comfyPage.currentUserPopover.close()
      accountSwitch.releaseWorkspaceList()
      await comfyPage.featureFlags.setServerFlagsPersistent({
        agent: { state: 'ready' },
      })
      await heldRead.promise
      await expect(agentPanel.consentDialog).toHaveCount(0)
      await expect
        .poll(() =>
          page.evaluate(() =>
            sessionStorage.getItem('Comfy.Workspace.Current'),
          ),
        )
        .not.toBeNull()
    })

    await use({
      route: await heldRead.promise,
      beginSwitch() {
        const active = (gate ??= deferred<void>())
        return () => {
          active.resolve()
          gate = undefined
        }
      },
    })
  },
  switchSession: async (
    { comfyPage, accountSwitch, agentPanel, heldLookup },
    use,
  ) => {
    const page = comfyPage.page
    const workspaceInSession = () =>
      page.evaluate(() => sessionStorage.getItem('Comfy.Workspace.Current'))
    await accountSwitch.prepareEmailLogin()
    await use(async (next, { offer = true } = {}) => {
      const confirmIdentity = heldLookup.beginSwitch()

      await test.step('Another tab signs out during consent', async () => {
        await inAnotherTab(page, async (tab) => {
          await tab.evaluate(() => {
            const key = Object.keys(localStorage).find((k) =>
              k.startsWith('firebase:authUser:'),
            )
            if (!key) throw new Error('Missing Firebase user')
            localStorage.removeItem(key)
          })
        })
        const poll = deferred<Request>()
        const signedOut = (route: Route) => {
          if (route.request().method() !== 'GET') return route.fallback()
          poll.resolve(route.request())
          return route.fulfill({
            ...jsonRoute(NO_WEB_SESSION),
            status: 401,
            headers: {
              'set-cookie': `${WEB_SESSION_COOKIE.name}=; Path=/; Max-Age=0; HttpOnly`,
            },
          })
        }
        await page.route('**/api/auth/session', signedOut)
        await page.evaluate(() =>
          document.dispatchEvent(new Event('visibilitychange')),
        )
        await expect.poll(workspaceInSession).toBeNull()
        const ended = await (await poll.promise).response()
        expect(ended?.status()).toBe(401)
        expect(await ended?.finished()).toBeNull()
        await expect(
          page.getByRole('heading', { name: 'Log in to your account' }),
        ).toBeVisible({ timeout: 30000 })
        await page.unroute('**/api/auth/session', signedOut)
        await expect(agentPanel.consentDialog).toHaveCount(0)
      })

      await test.step(`Sign in as account ${next}`, async () => {
        const restored = page.waitForResponse(
          (r) =>
            r.url().endsWith('/api/auth/session') &&
            r.request().method() === 'GET' &&
            r.status() === 200,
        )
        await page.getByRole('button', { name: 'Use email instead' }).click()
        await page
          .getByRole('textbox', { name: 'Email', exact: true })
          .fill(SWITCHED_ACCOUNTS[next].email)
        await page.getByLabel('Password', { exact: true }).fill('test-password')
        const freshRead = page.waitForRequest(
          (request) =>
            request.method() === 'GET' &&
            request.url().endsWith(AGENT_CONSENT_SETTING_ID),
        )
        await page.getByRole('button', { name: 'Sign in', exact: true }).click()
        await restored
        await expect(agentPanel.composer).toBeVisible()
        expect(
          (await (await freshRead).headerValue('cookie'))?.split('; '),
        ).toContain(`${WEB_SESSION_COOKIE.name}=${SWITCHED_ACCOUNTS[next].uid}`)
        const trigger = comfyPage.currentUserPopover.trigger
        await trigger.focus()
        await comfyPage.nextFrame()
        await trigger.press('Enter')
        await expect(
          comfyPage.currentUserPopover.root.getByText(
            SWITCHED_ACCOUNTS[next].email,
          ),
        ).toBeVisible()
        await comfyPage.currentUserPopover.close()
        await expect(agentPanel.consentDialog).toHaveCount(0)
      })

      await test.step(`Account ${next} is confirmed`, async () => {
        confirmIdentity()
        await comfyPage.featureFlags.setServerFlags({
          agent: { state: 'ready' },
        })
        if (offer) await expect(agentPanel.consentDialog).toBeVisible()
      })
    })
  },
})

sessionTest.describe(
  'Sign-out during consent lookup',
  {
    tag: ['@cloud', '@ui'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5421',
    },
  },
  () => {
    sessionTest.use({ agentConsentWebSession: true })
    for (const [next, outcome] of [
      ['A', 'delayed'],
      ['A', 'rejected'],
      ['A', 'aborted'],
      ['B', 'delayed'],
      ['B', 'rejected'],
      ['B', 'aborted'],
    ] as const)
      sessionTest(
        `discards the previous session decision for ${next} (${outcome})`,
        async ({
          comfyPage,
          switchSession,
          heldLookup,
          agentPanel,
          consentTelemetry,
        }) => {
          const page = comfyPage.page
          await switchSession(next)

          await test.step(`A's ${outcome} lookup cannot grant consent`, async () => {
            await settleConsentRead(heldLookup.route, outcome)
            await comfyPage.nextFrame()
            await expect(agentPanel.consentDialog).toBeVisible()
            await expect(
              agentPanel.consentDialog.getByText(
                "Couldn't load your Agent settings",
              ),
              `A's ${outcome} lookup must not fail ${next}'s card`,
            ).toHaveCount(0)
            await expect(
              page.getByRole('heading', { name: 'Log in to your account' }),
              `A's ${outcome} lookup must not sign ${next} out`,
            ).toHaveCount(0)
          })

          await test.step(`Declining leaves account ${next} without consent`, async () => {
            await agentPanel.consentRejectButton.click()
            await expect(agentPanel.consentDialog).toHaveCount(0)
            await expect(
              page.getByTestId('agent-coach-scrim'),
              'a declined offer must not start the Agent tour',
            ).toHaveCount(0)
            await agentPanel.sendMessage('Build a text-to-image workflow')
            await expect(agentPanel.consentDialog).toBeVisible()
            expect(
              consentTelemetry
                .filter((e) => e.event === 'app:agent_consent_offer_exited')
                .map((e) => e.properties.exit),
              `A's ${outcome} lookup must not be reported as ${next}'s failed read`,
            ).not.toContain('consent_read_failed')
          })
        },
      )

    sessionTest(
      "B's late retry cannot accept consent for returning account A",
      async ({
        comfyPage,
        agentPanel,
        switchSession,
        heldLookup,
        agentConsentSave,
        agentConsentWrites,
      }) => {
        const page = comfyPage.page
        const url = heldLookup.route.request().url()
        const reread = page.waitForRequest(
          (r) => r.url() === url && r.method() === 'GET',
        )
        await page.evaluate((url) => {
          void fetch(url)
        }, url)
        const second = await reread
        const first = await Promise.race([
          second.response().then(() => 'GET'),
          page.evaluate(async (url) => {
            await fetch(url, { method: 'HEAD' })
            return 'HEAD'
          }, url),
        ])
        expect(first).toBe('HEAD')
        await expect(agentPanel.consentDialog).toHaveCount(0)
        await switchSession('B')
        expect((await second.response())?.status()).toBe(404)
        await settleConsentRead(heldLookup.route, 'delayed')
        agentConsentSave.status = 500
        await agentPanel.consentAcceptButton.click()
        await expect(agentPanel.consentLoadError).toBeVisible()
        const release = deferred<void>()
        agentConsentSave.status = 200
        agentConsentSave.pending = release.promise
        const retry = comfyPage.page.waitForRequest(
          (r) =>
            r.method() === 'POST' && r.url().endsWith('/api/global-settings'),
        )
        try {
          await agentPanel.consentDialog
            .getByRole('button', { name: /try again/i })
            .click()
          await expect.poll(() => agentConsentWrites).toEqual([true, true])
          expect(
            (await (await retry).headerValue('cookie'))?.split('; '),
          ).toContain(`${WEB_SESSION_COOKIE.name}=${SWITCHED_ACCOUNTS.B.uid}`)
          await switchSession('A')
        } finally {
          release.resolve()
        }
        const response = await (await retry).response()
        expect(response?.status()).toBe(200)
        expect(await response?.finished()).toBeNull()
        await comfyPage.nextFrame()
        await expect(agentPanel.consentAcceptButton).toBeEnabled()
        await expect(
          comfyPage.page.getByTestId('agent-coach-scrim'),
        ).toHaveCount(0)
        await agentPanel.consentRejectButton.click()
        await expect(agentPanel.consentDialog).toHaveCount(0)
        await agentPanel.sendMessage('Build a text-to-image workflow')
        await expect(agentPanel.consentDialog).toBeVisible()
        expect(agentConsentWrites).toEqual([true, true])
      },
    )
  },
)

sessionTest.describe(
  'Consent reads that outlive two account switches',
  {
    tag: ['@cloud', '@ui'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5421',
    },
  },
  () => {
    sessionTest.use({ agentConsentWebSession: true })

    async function holdReads(
      page: Page,
      accounts: readonly (keyof typeof SWITCHED_ACCOUNTS)[],
    ) {
      const held = new Map(accounts.map((key) => [key, deferred<Route>()]))
      const taken = new Set<string>()
      await page.route(
        `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
        async (route) => {
          if (route.request().method() !== 'GET') return route.fallback()
          const cookies =
            (await route.request().headerValue('cookie'))?.split('; ') ?? []
          const owner = accounts.find(
            (key) =>
              !taken.has(key) &&
              cookies.includes(
                `${WEB_SESSION_COOKIE.name}=${SWITCHED_ACCOUNTS[key].uid}`,
              ),
          )
          if (!owner) return route.fallback()
          taken.add(owner)
          held.get(owner)!.resolve(route)
        },
      )
      return (key: keyof typeof SWITCHED_ACCOUNTS) => held.get(key)!.promise
    }

    for (const order of [
      ['B', 'A', 'C'],
      ['C', 'B', 'A'],
    ] as const)
      sessionTest(
        `old accepted reads cannot unlock account C (settled ${order.join(' → ')})`,
        async ({ comfyPage, agentPanel, switchSession, heldLookup }) => {
          const page = comfyPage.page
          const heldRead = await holdReads(page, ['B', 'C'])

          await test.step("B's consent read is still pending when B signs out", async () => {
            await switchSession('B', { offer: false })
            await heldRead('B')
            await expect(agentPanel.consentDialog).toHaveCount(0)
          })

          await test.step("C signs in while A's and B's reads are pending", async () => {
            await switchSession('C', { offer: false })
            await heldRead('C')
            await expect(agentPanel.consentDialog).toHaveCount(0)
          })

          await test.step(`Reads settle out of order: ${order.join(', ')}`, async () => {
            const settle = {
              A: () => settleConsentRead(heldLookup.route, 'delayed'),
              B: async () => settleConsentRead(await heldRead('B'), 'delayed'),
              C: async () => {
                const route = await heldRead('C')
                await route.fallback()
                expect((await route.request().response())?.status()).toBe(404)
                await expect(agentPanel.consentDialog).toBeVisible()
              },
            }
            const [earliest, middle, latest] = order
            await settle[earliest]()
            await comfyPage.nextFrame()
            await settle[middle]()
            await comfyPage.nextFrame()
            await settle[latest]()
            await comfyPage.nextFrame()
            await expect(agentPanel.consentDialog).toBeVisible()
            await expect(agentPanel.consentAcceptButton).toBeEnabled()
            await expect(
              page.getByTestId('agent-coach-scrim'),
              'an old accepted read must not start the Agent tour for C',
            ).toHaveCount(0)
          })

          await test.step('Declining leaves account C without consent', async () => {
            await agentPanel.consentRejectButton.click()
            await expect(agentPanel.consentDialog).toHaveCount(0)
            await expect(page.getByTestId('agent-coach-scrim')).toHaveCount(0)
            await agentPanel.sendMessage('Build a text-to-image workflow')
            await expect(agentPanel.consentDialog).toBeVisible()
          })
        },
      )

    sessionTest(
      "control: account C's own accepted read lets C send a message",
      async ({ comfyPage, agentPanel, switchSession, heldLookup }) => {
        const heldRead = await holdReads(comfyPage.page, ['B', 'C'])
        await switchSession('B', { offer: false })
        await heldRead('B')
        await switchSession('C', { offer: false })
        await settleConsentRead(await heldRead('B'), 'aborted')
        await settleConsentRead(heldLookup.route, 'aborted')
        await comfyPage.nextFrame()
        await expect(agentPanel.openButton).toBeHidden()
        await expect(agentPanel.consentDialog).toHaveCount(0)
        await settleConsentRead(await heldRead('C'), 'delayed')
        await comfyPage.nextFrame()
        await expect(agentPanel.openButton).toBeVisible()
        await expect(agentPanel.composer).toBeVisible()
        await expect(agentPanel.consentDialog).toHaveCount(0)
        const tour = comfyPage.page.getByTestId('agent-coach-scrim')
        await expect(tour).toBeVisible()
        await comfyPage.page.keyboard.press('Escape')
        await expect(tour).toBeHidden()
        const prompt = 'Describe my workflow'
        await agentPanel.sendMessage(prompt)
        await agentPanel.expectUserMessages([prompt])
        await expect(agentPanel.consentDialog).toHaveCount(0)
      },
    )
  },
)
