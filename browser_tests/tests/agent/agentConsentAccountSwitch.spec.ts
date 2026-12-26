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
import type { Request, Route } from '@playwright/test'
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

test.describe(
  'Sign-out during consent lookup',
  {
    tag: ['@cloud', '@ui'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5421',
    },
  },
  () => {
    test.use({ agentConsentWebSession: true })
    for (const [next, outcome] of [
      ['A', 'delayed'],
      ['A', 'rejected'],
      ['A', 'aborted'],
      ['B', 'delayed'],
      ['B', 'rejected'],
      ['B', 'aborted'],
    ] as const)
      test(`discards the previous session decision for ${next} (${outcome})`, async ({
        comfyPage,
        accountSwitch,
        agentPanel,
        consentTelemetry,
      }) => {
        const page = comfyPage.page
        const consentRoute = `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`
        const heldRead = deferred<Route>()
        const identityConfirmed = deferred<void>()
        const workspaceInSession = () =>
          page.evaluate(() => sessionStorage.getItem('Comfy.Workspace.Current'))

        await test.step('Account A signs in and its consent read is held', async () => {
          await comfyPage.featureFlags.setServerFlagsPersistent({
            agent: { state: 'ready' },
          })
          let pending = false
          await page.route(consentRoute, async (route) => {
            if (route.request().method() !== 'GET') return route.fallback()
            const cookie = await route.request().headerValue('cookie')
            const sessionA = `${WEB_SESSION_COOKIE.name}=${SWITCHED_ACCOUNTS.A.uid}`
            if (!pending && !cookie?.split('; ').includes(sessionA))
              return route.fulfill(jsonRoute(ACCEPTED_AGENT_CONSENT))
            if (pending) {
              await identityConfirmed.promise
              return route.fallback()
            }
            pending = true
            heldRead.resolve(route)
          })
          await accountSwitch.signInInAnotherTab('A')
          await comfyPage.currentUserPopover.open()
          await expect(
            comfyPage.currentUserPopover.root.getByText(
              'account-a@test.comfy.org',
            ),
          ).toBeVisible()
          await comfyPage.currentUserPopover.close()
          await comfyPage.featureFlags.setServerFlags({
            agent: { state: 'ready' },
          })
          await heldRead.promise
          await expect(agentPanel.consentDialog).toHaveCount(0)
          await expect.poll(workspaceInSession).not.toBeNull()
        })

        await test.step('Another tab signs out while the read is pending', async () => {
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
          ).toBeVisible()
          await page.unroute('**/api/auth/session', signedOut)
          await expect(agentPanel.consentDialog).toHaveCount(0)
        })

        await test.step(`Sign in as account ${next}`, async () => {
          await accountSwitch.prepareEmailLogin()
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
          await page
            .getByLabel('Password', { exact: true })
            .fill('test-password')
          const freshRead = page.waitForRequest(
            (request) =>
              request.method() === 'GET' &&
              request.url().endsWith(AGENT_CONSENT_SETTING_ID),
          )
          await page
            .getByRole('button', { name: 'Sign in', exact: true })
            .click()
          await restored
          await expect(agentPanel.composer).toBeVisible()
          expect(
            (await (await freshRead).headerValue('cookie'))?.split('; '),
          ).toContain(
            `${WEB_SESSION_COOKIE.name}=${SWITCHED_ACCOUNTS[next].uid}`,
          )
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

        await test.step(`Account ${next} is offered consent`, async () => {
          identityConfirmed.resolve()
          await comfyPage.featureFlags.setServerFlags({
            agent: { state: 'ready' },
          })
          await expect(agentPanel.consentDialog).toBeVisible()
        })

        await test.step(`A's ${outcome} lookup cannot grant consent`, async () => {
          await settleConsentRead(await heldRead.promise, outcome)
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
      })
  },
)
