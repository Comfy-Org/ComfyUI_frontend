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
const DRAFT_SKILL = 'unsaved-draft-skill'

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

type CatalogHealth = { user: boolean; builtin: boolean }

async function openAgentPanel(
  page: Page,
  health: CatalogHealth = { user: true, builtin: true }
): Promise<AgentPanel> {
  await bootAgentApp(page, true, {
    beforeNavigate: async (bootPage) => {
      await bootPage.route('**/api/agent/skills', (route) =>
        health.user
          ? route.fulfill(jsonRoute(USER_SKILLS))
          : route.fulfill({ status: 503, json: { error: 'Skills failed' } })
      )
      await bootPage.route('**/api/agent/skills/builtin', (route) =>
        health.builtin
          ? route.fulfill(jsonRoute(BUILTIN_SKILLS))
          : route.fulfill({ status: 503, json: { error: 'Skills failed' } })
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

async function openSkillsPanel(
  page: Page,
  agentPanel: AgentPanel
): Promise<void> {
  const submenu = await openSkillsSubmenu(page, agentPanel)
  await submenu
    .getByRole('menuitem', {
      name: enMessages.agent.manageSkills,
      exact: true
    })
    .click()
}

async function openRowMenu(
  page: Page,
  agentPanel: AgentPanel,
  skillName: string
): Promise<Locator> {
  await agentPanel.root
    .getByRole('button', {
      name: enMessages.agent.skillOptions.replace('{name}', skillName),
      exact: true
    })
    .click()
  const rowMenu = page.getByRole('menu')
  await expect(rowMenu).toBeVisible()
  return rowMenu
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

    test('shows the pointer cursor on the composer Back and Manage skills items', async ({
      page
    }) => {
      const agentPanel = await openAgentPanel(page)
      const submenu = await openSkillsSubmenu(page, agentPanel)

      const back = submenu.getByRole('menuitem', {
        name: enMessages.g.back,
        exact: true
      })
      const manage = submenu.getByRole('menuitem', {
        name: enMessages.agent.manageSkills,
        exact: true
      })
      await expect(back).toBeVisible()
      await expect(manage).toBeVisible()

      expect(await hoveredCursor(back)).toBe('pointer')
      expect(await hoveredCursor(manage)).toBe('pointer')
    })

    test('shows the pointer cursor on Retry for failed user skills', async ({
      page
    }) => {
      const agentPanel = await openAgentPanel(page, {
        user: false,
        builtin: true
      })
      const submenu = await openSkillsSubmenu(page, agentPanel)

      const retry = submenu.getByRole('menuitem', {
        name: enMessages.g.retry,
        exact: true
      })
      await expect(retry).toBeVisible()
      expect(await hoveredCursor(retry)).toBe('pointer')
    })

    test('shows the pointer cursor on Retry for failed Comfy skills', async ({
      page
    }) => {
      const agentPanel = await openAgentPanel(page, {
        user: true,
        builtin: false
      })
      const submenu = await openSkillsSubmenu(page, agentPanel)

      const retry = submenu.getByRole('menuitem', {
        name: enMessages.g.retry,
        exact: true
      })
      await expect(retry).toBeVisible()
      expect(await hoveredCursor(retry)).toBe('pointer')
    })

    test('shows the pointer cursor on Skills panel row actions', async ({
      page
    }) => {
      const agentPanel = await openAgentPanel(page)
      await openSkillsPanel(page, agentPanel)

      const rowMenu = await openRowMenu(page, agentPanel, USER_SKILL)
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

    test('shows the pointer cursor on the Discard draft items', async ({
      page
    }) => {
      const agentPanel = await openAgentPanel(page)
      await openSkillsPanel(page, agentPanel)
      const back = agentPanel.root.getByRole('button', {
        name: enMessages.agent.backToSkills,
        exact: true
      })

      await agentPanel.root
        .getByRole('button', { name: USER_SKILL, exact: true })
        .click()
      await agentPanel.root
        .getByLabel(enMessages.agent.skillWhenToUse)
        .fill('Light portraits with a softbox.')
      await back.click()

      const editRowMenu = await openRowMenu(page, agentPanel, USER_SKILL)
      const discardChanges = editRowMenu.getByRole('menuitem', {
        name: enMessages.agent.discardDraftChanges,
        exact: true
      })
      await expect(discardChanges).toBeVisible()
      expect(await hoveredCursor(discardChanges)).toBe('pointer')
      await page.keyboard.press('Escape')

      await agentPanel.root
        .getByRole('button', { name: enMessages.agent.addSkill, exact: true })
        .click()
      await agentPanel.root
        .getByLabel(enMessages.agent.skillName, { exact: true })
        .fill(DRAFT_SKILL)
      await back.click()

      const draftRowMenu = await openRowMenu(page, agentPanel, DRAFT_SKILL)
      const discard = draftRowMenu.getByRole('menuitem', {
        name: enMessages.agent.discardDraft,
        exact: true
      })
      await expect(discard).toBeVisible()
      expect(await hoveredCursor(discard)).toBe('pointer')
    })
  }
)
