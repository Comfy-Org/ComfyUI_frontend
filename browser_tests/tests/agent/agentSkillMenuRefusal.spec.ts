import type { AgentSkillListResponse } from '@comfyorg/ingest-types'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

// The body ComfyUI's agent host sends when the page was opened by a LAN address.
const REFUSAL = {
  error:
    'The agent only works when ComfyUI is opened on the computer it runs on, by a local address. Open http://127.0.0.1:8188 in a browser on that computer to use the agent.',
  code: 'agent_loopback_only'
}

const RECOVERED: AgentSkillListResponse = {
  skills: [
    {
      id: 'recovered-skill-id',
      name: 'recovered-skill',
      description: 'Listed once the catalog request succeeds.',
      body: 'Reply briefly.',
      body_hash: 'c'.repeat(64),
      created_at: '2026-12-02T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z'
    }
  ]
}

const test = agentTest.extend<{
  skillFailure: { status: number; json: { error: string; code?: string } }
}>({
  skillFailure: [{ status: 403, json: REFUSAL }, { option: true }],
  page: async ({ page, skillFailure }, use) => {
    await page.route('**/api/agent/skills', (route) =>
      route.fulfill(skillFailure)
    )
    await use(page)
  }
})

test.describe(
  'Agent skill menu load failure',
  {
    tag: ['@cloud', '@agent', '@ui'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-4408'
    }
  },
  () => {
    test('shows why a local-only refusal happened and offers no Retry', async ({
      page,
      agentPanel
    }) => {
      await agentPanel.open()
      await agentPanel.composer.fill('/')

      const menu = page.getByRole('menu', {
        name: enMessages.agent.skills,
        exact: true
      })
      await expect(menu.getByRole('status')).toContainText(REFUSAL.error)
      await expect(
        menu.getByRole('button', { name: enMessages.g.retry, exact: true })
      ).toBeHidden()
    })

    test.describe('when the failure is recoverable', () => {
      test.use({
        skillFailure: { status: 503, json: { error: 'Skills failed' } }
      })

      test('keeps the generic error, and Retry loads the skills', async ({
        page,
        agentPanel
      }) => {
        await agentPanel.open()
        await agentPanel.composer.fill('/')

        const menu = page.getByRole('menu', {
          name: enMessages.agent.skills,
          exact: true
        })
        await expect(menu.getByRole('status')).toContainText(
          enMessages.agent.skillsLoadError
        )
        const retry = menu.getByRole('button', {
          name: enMessages.g.retry,
          exact: true
        })
        await expect(retry).toBeVisible()

        await page.route('**/api/agent/skills', (route) =>
          route.fulfill(jsonRoute(RECOVERED))
        )
        await retry.click()
        await expect(
          menu.getByRole('menuitem', {
            name: RECOVERED.skills[0].name,
            exact: true
          })
        ).toBeVisible()
        await expect(retry).toBeHidden()
      })
    })
  }
)
