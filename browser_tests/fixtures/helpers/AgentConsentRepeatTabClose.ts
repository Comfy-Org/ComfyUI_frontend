import type { ErrorResponse, GlobalSetting } from '@comfyorg/ingest-types'
import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { CapturedTelemetryEvent } from '@e2e/fixtures/hostTelemetryFixture'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

import { closePanelInAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { TEAM_WORKSPACE_NAME } from '@e2e/fixtures/data/workspaceSwitcher'
import { WorkspaceAuthHelper } from '@e2e/fixtures/helpers/WorkspaceAuthHelper'
import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import { agentWorkspaceSwitcherTest } from '@e2e/tests/agent/agentWorkspaceSwitchFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const TEAM_TOKEN = 'Bearer mock-workspace-token-ws-team'

interface TeamConsentRead {
  prepare: (page: Page) => Promise<void>
  requested: () => boolean
  release: () => void
  complete: (page: Page) => Promise<void>
}

function createTeamConsentRead(): TeamConsentRead {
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
  return {
    requested: () => requested,
    release,
    complete: async (page) => {
      const response = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname.endsWith(
            `/api/global-settings/${AGENT_CONSENT_SETTING_ID}`
          ) && response.request().headers()['authorization'] === TEAM_TOKEN
      )
      release()
      expect(await (await response).finished()).toBeNull()
    },
    prepare: async (page) => {
      await page.route(
        'https://media.comfy.org/website/comfy-agent/**',
        (route) => route.fulfill({ status: 204 })
      )
      await page.route(
        `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
        async (route) => {
          const token = route.request().headers()['authorization']
          if (token !== TEAM_TOKEN) return route.fulfill(jsonRoute(accepted))
          requested = true
          await released
          return route.fulfill({
            ...jsonRoute({
              code: 'NOT_FOUND',
              message: 'Setting is not set for this user and workspace'
            } satisfies ErrorResponse),
            status: 404
          })
        }
      )
    }
  }
}

const base = mergeTests(agentWorkspaceSwitcherTest, hostTelemetryFixture)

export const repeatTabCloseTest = base.extend<{
  teamConsentRead: TeamConsentRead
}>({
  teamConsentRead: async ({}, use) => {
    const read = createTeamConsentRead()
    try {
      await use(read)
    } finally {
      read.release()
    }
  },
  agentWorkspaceBeforeNavigate: async ({ teamConsentRead }, use) =>
    use(teamConsentRead.prepare)
})

export async function startTeamOfferAfterPersonalClose(
  page: Page,
  agentPanel: AgentPanel,
  hostTelemetry: CapturedTelemetryEvent[],
  teamConsentRead: TeamConsentRead
): Promise<void> {
  await repeatTabCloseTest.step(
    'The personal workspace already has consent',
    async () => {
      await expect
        .poll(() =>
          hostTelemetry
            .filter((e) => e.event === 'app:agent_consent_offer_exited')
            .map((e) => e.properties.exit)
        )
        .toEqual(['consent_already_accepted'])
    }
  )

  await repeatTabCloseTest.step(
    'Another tab closes the panel in the personal workspace',
    async () => {
      await closePanelInAnotherTab(page)
      await expect(agentPanel.root).toHaveCount(0)
    }
  )

  await repeatTabCloseTest.step(
    'Switching to the team workspace starts its own offer',
    async () => {
      await new WorkspaceAuthHelper(page).openSwitcherPanel()
      await page
        .getByTestId('workspace-switcher-panel')
        .getByText(TEAM_WORKSPACE_NAME, { exact: true })
        .click()
      await expect(
        page.getByTestId('workspace-switcher-trigger')
      ).toContainText(TEAM_WORKSPACE_NAME)
      await expect.poll(teamConsentRead.requested).toBe(true)
      await page.keyboard.press('Escape')
    }
  )
}

export const shownTriggers = (hostTelemetry: CapturedTelemetryEvent[]) =>
  hostTelemetry
    .filter((e) => e.event === 'app:agent_consent_shown')
    .map((e) => e.properties.trigger)
