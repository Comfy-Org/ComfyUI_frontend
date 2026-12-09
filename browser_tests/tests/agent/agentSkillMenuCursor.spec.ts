import type {
  AgentBuiltinSkillListResponse,
  AgentSkillListResponse
} from '@comfyorg/ingest-types'
import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentTest as test,
  bootAgentApp
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const USER_SKILL = 'portrait-lighting'
const BUILTIN_SKILL = 'batch-generation'

const USER_SKILLS: AgentSkillListResponse = {
  skills: [
    {
      id: 'portrait-lighting-id',
      name: USER_SKILL,
      description: 'Light portraits softly.',
      body: 'Reply briefly; do not run workflows.',
      body_hash: 'a'.repeat(64),
      created_at: '2026-11-22T00:00:00Z',
      updated_at: '2026-11-22T00:00:00Z'
    }
  ]
}

const BUILTIN_SKILLS: AgentBuiltinSkillListResponse = {
  skills: [{ name: BUILTIN_SKILL, description: 'Run a batch of prompts.' }]
}

async function openAgentPanel(page: Page): Promise<AgentPanel> {
  await bootAgentApp(page, true, {
    beforeNavigate: async (bootPage) => {
      await bootPage.route('**/api/agent/skills', (route) =>
        route.fulfill(jsonRoute(USER_SKILLS))
      )
      await bootPage.route('**/api/agent/skills/builtin', (route) =>
        route.fulfill(jsonRoute(BUILTIN_SKILLS))
      )
    }
  })
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  return agentPanel
}

async function openSkillsSubmenu(
  page: Page,
  agentPanel: AgentPanel
): Promise<Locator> {
  await agentPanel.root
    .getByRole('button', { name: enMessages.agent.addToPrompt })
    .click()
  await page
    .getByRole('menuitem', { name: enMessages.agent.skills, exact: true })
    .click()
  const submenu = page.getByRole('menu', {
    name: enMessages.agent.skills,
    exact: true
  })
  await expect(submenu).toBeVisible()
  return submenu
}

async function hoveredCursor(item: Locator): Promise<string> {
  await item.hover()
  return item.evaluate((el) => getComputedStyle(el).cursor)
}

test.describe(
  'Agent skill menu cursor',
  { tag: ['@cloud', '@agent', '@ui'] },
  () => {
    test('shows the pointer cursor on composer skill items', async ({
      page
    }) => {
      const agentPanel = await openAgentPanel(page)
      const submenu = await openSkillsSubmenu(page, agentPanel)

      const userSkill = submenu.getByRole('menuitem', {
        name: USER_SKILL,
        exact: true
      })
      const builtinSkill = submenu.getByRole('menuitem', {
        name: BUILTIN_SKILL,
        exact: true
      })
      await expect(userSkill).toBeVisible()
      await expect(builtinSkill).toBeVisible()

      expect(await hoveredCursor(userSkill)).toBe('pointer')
      expect(await hoveredCursor(builtinSkill)).toBe('pointer')
    })

    test('shows the pointer cursor on Skills panel row actions', async ({
      page
    }) => {
      const agentPanel = await openAgentPanel(page)
      const submenu = await openSkillsSubmenu(page, agentPanel)
      await submenu
        .getByRole('menuitem', {
          name: enMessages.agent.manageSkills,
          exact: true
        })
        .click()

      await agentPanel.root
        .getByRole('button', {
          name: enMessages.agent.skillOptions.replace('{name}', USER_SKILL),
          exact: true
        })
        .click()

      const rowMenu = page.getByRole('menu')
      const edit = rowMenu.getByRole('menuitem', {
        name: enMessages.g.edit,
        exact: true
      })
      const remove = rowMenu.getByRole('menuitem', {
        name: enMessages.g.delete,
        exact: true
      })
      await expect(edit).toBeVisible()

      expect(await hoveredCursor(edit)).toBe('pointer')
      expect(await hoveredCursor(remove)).toBe('pointer')
    })
  }
)
