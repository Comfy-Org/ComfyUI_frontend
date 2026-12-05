import type { GlobalSetting } from '@comfyorg/ingest-types'
import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { CapturedTelemetryEvent } from '@e2e/fixtures/hostTelemetryFixture'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

import { TEAM_WORKSPACE_NAME } from '@e2e/fixtures/data/workspaceSwitcher'
import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentWorkspaceSwitcherTest } from '@e2e/tests/agent/agentWorkspaceSwitchFixture'

const test = mergeTests(agentWorkspaceSwitcherTest, hostTelemetryFixture)

interface TeamConsentRead {
  requested: () => boolean
  release: () => void
}

async function routeConsentByWorkspace(page: Page): Promise<TeamConsentRead> {
  let requested = false
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const accepted: GlobalSetting = {
    key: AGENT_CONSENT_SETTING_ID,
    value: true,
    updated_at: '2026-12-05T00:00:00Z'
  }
  await page.route(
    `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
    async (route) => {
      const token = route.request().headers()['authorization']
      if (token !== 'Bearer mock-workspace-token-ws-team')
        return route.fulfill(jsonRoute(accepted))
      requested = true
      await released
      return route.fulfill({
        ...jsonRoute({
          code: 'NOT_FOUND',
          message: 'Setting is not set for this user and workspace'
        }),
        status: 404
      })
    }
  )
  return { requested: () => requested, release }
}

async function closeInAnotherTab(page: Page): Promise<void> {
  const otherTab = await page.context().newPage()
  const otherTabUrl = `${new URL(page.url()).origin}/__other-agent-tab`
  await otherTab.route(otherTabUrl, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' })
  )
  await otherTab.goto(otherTabUrl)
  await otherTab.evaluate(() => {
    localStorage.setItem('Comfy.AgentPanel.open', 'false')
    localStorage.setItem('Comfy.AgentPanel.autoOpenEnded', crypto.randomUUID())
  })
  await otherTab.close()
}

async function waitForTeamOfferToSettle(
  page: Page,
  teamConsentRead: TeamConsentRead
): Promise<void> {
  const teamReadFinished = page.waitForEvent(
    'requestfinished',
    (request) =>
      request.url().includes(AGENT_CONSENT_SETTING_ID) &&
      request.headers()['authorization'] ===
        'Bearer mock-workspace-token-ws-team'
  )
  teamConsentRead.release()
  await teamReadFinished
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve, 0))
      )
  )
}

async function startTeamOfferAfterPersonalClose(
  page: Page,
  agentPanel: AgentPanel,
  hostTelemetry: CapturedTelemetryEvent[]
): Promise<TeamConsentRead> {
  await page.route('https://media.comfy.org/website/comfy-agent/**', (route) =>
    route.fulfill({ status: 204 })
  )
  const teamConsentRead = await routeConsentByWorkspace(page)
  await page.evaluate(() => {
    localStorage.removeItem('Comfy.AgentPanel.autoOpenEnded')
    localStorage.removeItem('Comfy.AgentPanel.activationVisits')
  })
  await page.reload()
  hostTelemetry.splice(0)

  await test.step('The personal workspace already has consent', async () => {
    await expect
      .poll(() =>
        hostTelemetry
          .filter((e) => e.event === 'app:agent_consent_offer_exited')
          .map((e) => e.properties.exit)
      )
      .toEqual(['consent_already_accepted'])
  })

  await test.step('Another tab closes the panel in the personal workspace', async () => {
    await closeInAnotherTab(page)
    await expect(agentPanel.root).toHaveCount(0)
  })

  await test.step('Switching to the team workspace starts its own offer', async () => {
    await page.getByRole('button', { name: 'Current user' }).click()
    await page.getByTestId('workspace-switcher-trigger').click()
    await page
      .getByTestId('workspace-switcher-panel')
      .getByText(TEAM_WORKSPACE_NAME, { exact: true })
      .click()
    await expect(page.getByTestId('workspace-switcher-trigger')).toContainText(
      TEAM_WORKSPACE_NAME
    )
    await expect.poll(teamConsentRead.requested).toBe(true)
    await page.keyboard.press('Escape')
  })

  return teamConsentRead
}

const shownTriggers = (hostTelemetry: CapturedTelemetryEvent[]) =>
  hostTelemetry
    .filter((e) => e.event === 'app:agent_consent_shown')
    .map((e) => e.properties.trigger)

test.describe(
  'Startup card after repeated closes in another tab',
  { tag: '@ui' },
  () => {
    test.use({ agentWorkspaceFeatures: { enable_telemetry: true } })

    test('keeps the next workspace card closed when another tab closes the panel again', async ({
      page,
      agentPanel,
      agentIdentityReads: _agentIdentityReads,
      hostTelemetry
    }) => {
      const dialog = agentPanel.consentDialog
      const teamConsentRead = await startTeamOfferAfterPersonalClose(
        page,
        agentPanel,
        hostTelemetry
      )

      await test.step('Another tab closes the panel again; the team offer ends without the card', async () => {
        await expect(dialog).toHaveCount(0)
        await closeInAnotherTab(page)
        await waitForTeamOfferToSettle(page, teamConsentRead)
        await expect
          .poll(() =>
            hostTelemetry
              .filter((e) => e.event === 'app:agent_consent_offer_exited')
              .map((e) => e.properties.exit)
          )
          .toContain('activation_window_complete')
        await expect(dialog).toHaveCount(0)
      })

      await test.step('The Agent button still asks for consent', async () => {
        await agentPanel.openButton.click()
        await expect(dialog).toBeVisible()
        await expect
          .poll(() => shownTriggers(hostTelemetry))
          .toEqual(['button_click'])
      })
    })

    test('still shows the team workspace card after a close in the personal workspace', async ({
      page,
      agentPanel,
      agentIdentityReads: _agentIdentityReads,
      hostTelemetry
    }) => {
      const dialog = agentPanel.consentDialog
      const teamConsentRead = await startTeamOfferAfterPersonalClose(
        page,
        agentPanel,
        hostTelemetry
      )

      await test.step('The team offer shows its own card', async () => {
        await waitForTeamOfferToSettle(page, teamConsentRead)
        await expect(dialog).toBeVisible()
        await expect
          .poll(() => shownTriggers(hostTelemetry))
          .toEqual(['first_load'])
      })
    })
  }
)
