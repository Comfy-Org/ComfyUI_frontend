import type {
  BillingBalanceResponse,
  BillingStatusResponse,
} from '@comfyorg/ingest-types'
import {
  agentTest,
  bootAgentApp,
  mockAgentTurnApi,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import { DEFAULT_BILLING_STATUS } from '@e2e/fixtures/utils/cloudBillingMocks'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { expect, mergeTests } from '@playwright/test'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const FLAG = 'agent-free-use-message-placement'

function billingStatus({
  grantHeld,
  agentHasFunds = true,
}: {
  grantHeld: boolean
  agentHasFunds?: boolean
}): BillingStatusResponse {
  return {
    ...DEFAULT_BILLING_STATUS,
    billing_rail: 'stripe',
    has_funds: agentHasFunds,
    scoped_effective_has_funds: { agent: agentHasFunds },
    scoped_has_funds: { agent: grantHeld },
  }
}

const test = mergeTests(agentTest, hostTelemetryFixture, webSocketFixture)

test.describe(
  'Cloud Agent free-use notice',
  {
    tag: ['@cloud', '@agent', '@ui'],
  },
  () => {
    test('keeps the selected near-composer notice without reading the retired flag', async ({
      hostTelemetryWithoutBuildStamp,
      page,
    }) => {
      await bootAgentApp(page, true, {
        features: { [FLAG]: 'near-composer', enable_telemetry: true },
        billingStatus: billingStatus({ grantHeld: true }),
      })
      const agentPanel = new AgentPanel(page)

      await agentPanel.open()
      const notice = agentPanel.root.getByRole('note', {
        name: 'Free use notice',
      })
      await expect(notice).toBeVisible()
      await expect(notice).toHaveAttribute('data-placement', 'near-composer')
      expect(
        hostTelemetryWithoutBuildStamp.filter(
          ({ event }) => event === 'app:agent_free_use_exposure',
        ),
      ).toEqual([])
    })

    test('warns an owner before the free Agent allowance runs out and keeps dismissal through remount', async ({
      page,
    }) => {
      await bootAgentApp(page, true, {
        billingStatus: billingStatus({
          grantHeld: true,
          agentHasFunds: false,
        }),
        billingBalance: {
          amount_micros: 0,
          currency: 'usd',
          scoped_balance_cents: { agent: 12 },
        } satisfies BillingBalanceResponse,
      })
      const agentPanel = new AgentPanel(page)

      await agentPanel.open()

      await expect(agentPanel.lowAllowanceNotice).toBeVisible()
      await expect(agentPanel.lowAllowanceNotice).toContainText(
        'Your free Agent allowance is almost used up.',
      )
      await expect(
        agentPanel.lowAllowanceNotice.getByRole('button', {
          name: 'Add credits',
        }),
      ).toBeVisible()
      await expect(
        agentPanel.composerStack.getByRole('note', {
          name: 'Free use notice',
        }),
      ).toHaveCount(0)

      await agentPanel.lowAllowanceNotice
        .getByRole('button', { name: 'Dismiss' })
        .click()
      await expect(agentPanel.lowAllowanceNotice).toHaveCount(0)

      await agentPanel.close()
      await agentPanel.open()

      await expect(agentPanel.lowAllowanceNotice).toHaveCount(0)
    })
  },
)

test.describe(
  'Local Agent free-use notice',
  { tag: ['@oss', '@agent', '@ui'] },
  () => {
    test('shows the local default only while an Agent grant is available', async ({
      page,
    }) => {
      await bootAgentApp(page, true, {
        features: { enable_telemetry: true },
        billingStatus: billingStatus({ grantHeld: true }),
      })
      const agentPanel = new AgentPanel(page)

      await agentPanel.open()

      const notice = agentPanel.root.getByRole('note', {
        name: 'Free use notice',
      })
      await expect(notice).toBeVisible()
      await expect(notice).toContainText('Try your first chat for free!')
      await expect(notice).toHaveAttribute('data-placement', 'near-composer')
      await expect(
        notice.getByRole('link', { name: 'Learn more' }),
      ).toHaveAttribute(
        'href',
        /^https:\/\/docs\.comfy\.org\/agent-tools\/in-app-agent\?utm_source=\w+&utm_medium=product&utm_campaign=agent_panel#what-it-costs$/,
      )
    })

    test('explains workspace-credit use when Local starts without an Agent grant', async ({
      page,
    }) => {
      await bootAgentApp(page, true, {
        features: { enable_telemetry: true },
        billingStatus: billingStatus({
          grantHeld: false,
          agentHasFunds: false,
        }),
      })
      const agentPanel = new AgentPanel(page)

      await agentPanel.open()

      const notice = agentPanel.root.getByRole('note', {
        name: 'Agent cost notice',
      })
      await expect(notice).toBeVisible()
      await expect(notice).toContainText(
        'Comfy Agent uses your workspace credits',
      )
      await expect(
        notice.getByRole('link', { name: 'Learn more' }),
      ).toHaveAttribute(
        'href',
        /^https:\/\/docs\.comfy\.org\/agent-tools\/in-app-agent\?utm_source=\w+&utm_medium=product&utm_campaign=agent_panel#what-it-costs$/,
      )
    })

    for (const { name, grantHeld } of [
      { name: 'Free use notice', grantHeld: true },
      { name: 'Agent cost notice', grantHeld: false },
    ]) {
      test(`shows the ${name} as a banded notice and keeps it dismissed after reopening`, async ({
        page,
      }) => {
        await bootAgentApp(page, true, {
          features: { enable_telemetry: true },
          billingStatus: billingStatus({
            grantHeld,
            agentHasFunds: grantHeld,
          }),
        })
        const agentPanel = new AgentPanel(page)

        await agentPanel.open()

        const notice = agentPanel.root.getByRole('note', { name })
        await expect(notice).toBeVisible()
        await expect(notice.getByTestId('notice-icon')).toBeVisible()
        expect(
          await notice.evaluate(
            (element) => getComputedStyle(element, '::before').width,
          ),
        ).toBe('4px')

        await notice.getByRole('button', { name: 'Dismiss' }).click()
        await expect(notice).toHaveCount(0)

        await agentPanel.close()
        await agentPanel.open()

        await expect(agentPanel.root.getByRole('note', { name })).toHaveCount(0)
      })
    }

    test('removes the free-use claim after the local Agent grant is spent', async ({
      getAgentSocket,
      page,
    }) => {
      const accepted = {
        thread_id: '783eff5c-2133-45bb-9733-2b9637d3e79c',
        message_id: 'fb9d7a52-bc14-43c5-9039-52a346507e96',
        workflow_id: 'a385d379-9f50-4495-975d-b310a62370f6',
      }
      await mockAgentTurnApi(page, accepted)
      await bootAgentApp(page, true, {
        features: { enable_telemetry: true },
        billingStatus: billingStatus({ grantHeld: true }),
      })
      const agentPanel = new AgentPanel(page)

      await agentPanel.open()
      const notice = agentPanel.root.getByRole('note', {
        name: 'Free use notice',
      })
      await expect(notice).toBeVisible()

      await page.route('**/api/billing/status', (route) =>
        route.fulfill({ json: billingStatus({ grantHeld: false }) }),
      )
      const billingRead = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          new URL(response.url()).pathname === '/api/billing/status',
      )
      const turnAccepted = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          /^\/api\/agent\/threads\/[^/]+\/messages$/.test(
            new URL(response.url()).pathname,
          ),
      )
      await agentPanel.sendMessage('Use the current workflow')
      const socket = await getAgentSocket()
      await turnAccepted
      await expect(agentPanel.stopButton).toBeVisible()
      const completed: AgentWsEvent = {
        type: 'agent_message_done',
        data: { ...accepted, usage: null },
      }
      socket.send(JSON.stringify(completed))
      await billingRead

      await expect(notice).toBeHidden()
    })
  },
)
