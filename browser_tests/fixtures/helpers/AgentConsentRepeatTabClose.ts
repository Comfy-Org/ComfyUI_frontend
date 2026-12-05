import type { GlobalSetting } from '@comfyorg/ingest-types'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { CapturedTelemetryEvent } from '@e2e/fixtures/hostTelemetryFixture'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

import { TEAM_WORKSPACE_NAME } from '@e2e/fixtures/data/workspaceSwitcher'
import { networkIsolationFixture as test } from '@e2e/fixtures/networkIsolationFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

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

export async function closeInAnotherTab(page: Page): Promise<void> {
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

export async function startTeamOfferAfterPersonalClose(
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
  hostTelemetry.splice(0)
  await page.reload()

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

export const shownTriggers = (hostTelemetry: CapturedTelemetryEvent[]) =>
  hostTelemetry
    .filter((e) => e.event === 'app:agent_consent_shown')
    .map((e) => e.properties.trigger)
