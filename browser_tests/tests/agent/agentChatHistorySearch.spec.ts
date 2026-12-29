import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  SEARCHABLE_WORKFLOW_NAME,
  WIDE_CLIPPED_TITLE,
  agentThreadPage,
  searchableAgentThreads,
  searchableWorkflowList,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe('Agent chat history search', { tag: ['@cloud', '@ui'] }, () => {
  test.beforeEach(async ({ page, agentFlagEnabled }) => {
    await bootAgentApp(page, agentFlagEnabled, {
      beforeNavigate: async (bootPage) => {
        await bootPage.route(/\/api\/agent\/threads(?:\?.*)?$/, (route) =>
          route.fulfill(jsonRoute(agentThreadPage(searchableAgentThreads))),
        )
        await bootPage.route(/\/api\/workflows(?:\?.*)?$/, (route) =>
          route.fulfill(jsonRoute(searchableWorkflowList)),
        )
      },
    })
  })

  test('finds a chat by its first message and shows where it matched', async ({
    page,
  }) => {
    const agent = new AgentPanel(page)
    const panel = await agent.openHistory(30_000)

    await agent.historySearchField.fill('lighting')

    await expect(
      panel.getByRole('button', { name: 'Portrait upscale', exact: true }),
    ).toBeVisible()
    await expect(
      panel.getByRole('button', { name: 'Weekly plan', exact: true }),
    ).toBeHidden()
    await expect(
      panel.getByText(enMessages.agent.historyMatchMessage),
    ).toBeVisible()
  })

  test('says when nothing matches, then restores the list when cleared', async ({
    page,
  }) => {
    const agent = new AgentPanel(page)
    const panel = await agent.openHistory(30_000)

    await agent.historySearchField.fill('zzzq')
    await expect(panel.getByText('No chats match "zzzq"')).toBeVisible()

    await agent.historySearchClearButton.click()
    await expect(
      agent.historyRecentRegion.getByRole('button', {
        name: 'Weekly plan',
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      agent.historyRecentRegion.getByRole('button', {
        name: 'Animate image',
        exact: true,
      }),
    ).toBeVisible()
  })

  test('Esc clears the query first, then leaves History', async ({ page }) => {
    const agent = new AgentPanel(page)
    await agent.openHistory(30_000)
    const field = agent.historySearchField
    await field.fill('plan')

    await field.press('Escape')
    await expect(field).toHaveValue('')
    await expect(agent.historyHeading).toBeVisible()

    await field.press('Escape')
    await expect(agent.historyHeading).toBeHidden()
  })

  test('shows a visible Workflow match line when a narrow panel clips the workflow tail', async ({
    page,
  }) => {
    const agent = new AgentPanel(page)
    const panel = await agent.openHistory(30_000)

    await agent.historySearchField.fill('copy')

    const row = panel.getByRole('button', {
      name: 'Animate image',
      exact: true,
    })
    await expect(row).toBeVisible()
    const workflowTail = row.getByTitle(SEARCHABLE_WORKFLOW_NAME)
    await expect(workflowTail).toBeVisible()
    await expect(
      row.getByText(enMessages.agent.historyMatchWorkflow),
    ).toBeHidden()

    await page.setViewportSize({ width: 200, height: 720 })

    await expect
      .poll(() =>
        workflowTail.evaluate((el) => el.scrollWidth > el.clientWidth),
      )
      .toBe(true)

    const matchLabel = row.getByText(enMessages.agent.historyMatchWorkflow)
    await expect(matchLabel).toBeVisible()

    const matchHighlight = matchLabel.locator('..').locator('mark')
    await expect(matchHighlight).toHaveText('copy')
    await expect
      .poll(async () => {
        const [lineBox, markBox] = await Promise.all([
          matchLabel.locator('..').boundingBox(),
          matchHighlight.boundingBox(),
        ])
        return (
          lineBox !== null &&
          markBox !== null &&
          markBox.width > 0 &&
          markBox.x >= lineBox.x &&
          markBox.x + markBox.width <= lineBox.x + lineBox.width + 1
        )
      })
      .toBe(true)
  })

  test('shows visible Title and Message match lines when CSS clips wide matches inside the character budget', async ({
    page,
  }) => {
    const agent = new AgentPanel(page)
    const panel = await agent.openHistory(30_000)

    await agent.historySearchField.fill('prism')

    const titleRow = panel.getByRole('button', {
      name: WIDE_CLIPPED_TITLE,
      exact: true,
    })
    const titleMatchLabel = titleRow.getByText(
      enMessages.agent.historyMatchTitle,
    )
    await expect(titleMatchLabel).toBeVisible()
    const titleMatchHighlight = titleMatchLabel.locator('..').locator('mark')
    await expect(titleMatchHighlight).toHaveText('prism')
    await expect
      .poll(async () => {
        const [lineBox, markBox] = await Promise.all([
          titleMatchLabel.locator('..').boundingBox(),
          titleMatchHighlight.boundingBox(),
        ])
        return (
          lineBox !== null &&
          markBox !== null &&
          markBox.width > 0 &&
          markBox.x >= lineBox.x &&
          markBox.x + markBox.width <= lineBox.x + lineBox.width + 1
        )
      })
      .toBe(true)

    const previewRow = panel.getByRole('button', {
      name: 'Wide preview chat',
      exact: true,
    })
    const previewMatchLabel = previewRow.getByText(
      enMessages.agent.historyMatchMessage,
    )
    await expect(previewMatchLabel).toBeVisible()
    const previewMatchHighlight = previewMatchLabel
      .locator('..')
      .locator('mark')
    await expect(previewMatchHighlight).toHaveText('prism')
    await expect
      .poll(async () => {
        const [lineBox, markBox] = await Promise.all([
          previewMatchLabel.locator('..').boundingBox(),
          previewMatchHighlight.boundingBox(),
        ])
        return (
          lineBox !== null &&
          markBox !== null &&
          markBox.width > 0 &&
          markBox.x >= lineBox.x &&
          markBox.x + markBox.width <= lineBox.x + lineBox.width + 1
        )
      })
      .toBe(true)
  })
})
