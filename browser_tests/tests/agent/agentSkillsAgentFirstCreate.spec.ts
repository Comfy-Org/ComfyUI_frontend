import {
  agentSkillsScreenTest as test,
  BUDGET_409_MESSAGE,
  EXISTING_SKILL,
} from '@e2e/fixtures/agentSkillsScreenFixture'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe(
  'Agent skills screen agent-first creation',
  { tag: ['@cloud', '@agent', '@ui'] },
  () => {
    test('opens a prefilled unsent chat in the same tab from the empty Skills screen', async ({
      page,
      agentPanel,
      workflowTabs,
      postedMessages,
      openSkillsScreen,
    }) => {
      const initialTabCount = await workflowTabs.count()
      await openSkillsScreen()

      await expect(
        agentPanel.root.getByText(enMessages.agent.skillsEmptyTitle, {
          exact: true,
        }),
      ).toBeVisible()
      await expect(
        agentPanel.root.getByText(enMessages.agent.skillsEmptyBody, {
          exact: true,
        }),
      ).toBeVisible()
      await expect(
        agentPanel.root.getByRole('heading', {
          name: enMessages.agent.yourSkills,
          exact: true,
        }),
      ).toHaveCount(0)

      const createButton = agentPanel.root.getByRole('button', {
        name: enMessages.agent.createSkillWithAgent,
        exact: true,
      })
      await expect(createButton).toHaveCount(1)
      await createButton.click()

      await expect(agentPanel.composer).toBeVisible()
      await expect(agentPanel.composer).toBeFocused()
      await expect
        .poll(() => agentPanel.composer.evaluate((el) => el.textContent))
        .toBe(enMessages.agent.createSkillPrompt)
      await expect(workflowTabs).toHaveCount(initialTabCount)
      expect(postedMessages).toEqual([])

      await page.keyboard.type('upscales renders to 4K')
      await expect
        .poll(() => agentPanel.composer.evaluate((el) => el.textContent))
        .toBe(`${enMessages.agent.createSkillPrompt}upscales renders to 4K`)
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
      await expect
        .poll(() => agentPanel.composer.evaluate((el) => el.textContent))
        .toBe('')
      expect(postedMessages).toEqual([])
    })

    test.describe('with existing skills and an active thread', () => {
      test.use({
        initialSkillList: { skills: [EXISTING_SKILL] },
        restoredThread: true,
      })

      test('opens a new blank chat in the same tab with the prefilled composer from the header button', async ({
        agentPanel,
        workflowTabs,
        postedMessages,
        openSkillsScreen,
      }) => {
        const initialTabCount = await workflowTabs.count()
        await openSkillsScreen()

        await expect(
          agentPanel.root.getByRole('heading', {
            name: enMessages.agent.yourSkills,
            exact: true,
          }),
        ).toBeVisible()
        await expect(
          agentPanel.root.getByRole('button', {
            name: EXISTING_SKILL.name,
            exact: true,
          }),
        ).toBeVisible()
        await expect(agentPanel.root.getByText(/\bbytes\b/i)).toHaveCount(0)

        const createButton = agentPanel.root.getByRole('button', {
          name: enMessages.agent.createWithAgent,
          exact: true,
        })
        await expect(createButton).toHaveCount(1)
        await createButton.click()

        await expect(agentPanel.userMessageBubbles).toHaveCount(0)
        await expect(agentPanel.composer).toBeVisible()
        await expect(agentPanel.composer).toBeFocused()
        await expect
          .poll(() => agentPanel.composer.evaluate((el) => el.textContent))
          .toBe(enMessages.agent.createSkillPrompt)
        await expect(workflowTabs).toHaveCount(initialTabCount)
        expect(postedMessages).toEqual([])
      })
    })

    test.describe('when saving an edited skill hits a 409 refusal', () => {
      test.use({
        initialSkillList: { skills: [EXISTING_SKILL] },
        publishConflictMessage: BUDGET_409_MESSAGE,
      })

      test('renders the neutral title, verbatim server message, and hint', async ({
        agentPanel,
        openSkillsScreen,
      }) => {
        await openSkillsScreen()

        await agentPanel.root
          .getByRole('button', { name: EXISTING_SKILL.name, exact: true })
          .click()
        await expect(
          agentPanel.root.getByRole('heading', {
            name: enMessages.agent.editSkill,
            exact: true,
          }),
        ).toBeVisible()

        const nameInput = agentPanel.root.getByRole('textbox', {
          name: enMessages.agent.skillName,
          exact: true,
        })
        await expect(nameInput).toBeDisabled()

        const instructions = agentPanel.root.getByRole('textbox', {
          name: enMessages.agent.skillInstructions,
          exact: true,
        })
        await instructions.fill('Keep the horizon level and use warm light.')
        await agentPanel.root
          .getByRole('button', { name: enMessages.g.save, exact: true })
          .click()

        const alert = agentPanel.root.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(alert).toContainText(enMessages.agent.skillLimitTitle)
        await expect(alert).toContainText(BUDGET_409_MESSAGE)
        await expect(alert).toContainText(enMessages.agent.skillLimitHint)
        await expect(
          agentPanel.root.getByText('42 bytes', { exact: true }),
        ).toBeInViewport()
        await expect(instructions).toHaveValue(
          'Keep the horizon level and use warm light.',
        )
      })
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26128
test.describe('Blank chat reset', { tag: ['@cloud', '@agent', '@ui'] }, () => {
  test.use({
    initialSkillList: { skills: [EXISTING_SKILL] },
    restoredThread: true,
  })

  const labels = enMessages.agent
  const held = 'Keep this skipped request'

  async function switchAway(
    page: Page,
    agentPanel: AgentPanel,
    blankDraft = '',
  ) {
    const newChat = agentPanel.root.getByRole('button', {
      name: labels.newChat,
    })
    const queue = agentPanel.root.getByTestId('agent-prompt-queue')

    const draft = 'Draft for the existing conversation'
    await agentPanel.composer.fill(draft)
    await newChat.click()
    await expect(agentPanel.userMessageBubbles).toHaveCount(0)
    await agentPanel.composer.fill(held)
    // Seed the post-Skip state synchronously before the send watcher runs.
    await page.evaluate((text) => {
      const store = document
        .getElementById('vue-app')
        ?.__vue_app__?.config.globalProperties.$pinia._s.get('agentPromptQueue')
      if (!store) throw new Error('Missing prompt queue')
      const { id } = store.enqueueFromComposer(text, [], [])
      store.begin(id)
      store.withdraw(id)
    }, held)
    await agentPanel.composer.fill(blankDraft)
    await expect(queue).toContainText(held)
    await agentPanel.openChatFromHistory(
      'Long composer performance conversation',
    )
    await expect(agentPanel.userMessageBubbles).toHaveCount(1)
    await expect(agentPanel.composer).toHaveText(draft)
    await expect(queue).toHaveCount(0)
  }

  async function deleteHeldPrompt(agentPanel: AgentPanel) {
    const queue = agentPanel.root.getByTestId('agent-prompt-queue')
    await expect(agentPanel.userMessageBubbles).toHaveCount(0)
    await expect(queue).toContainText(held)
    await queue.getByRole('button', { name: labels.queue.delete }).click()
    await expect(queue).toHaveCount(0)
  }

  test('New Chat keeps a skipped prompt and the newer blank draft', async ({
    page,
    agentPanel,
    postedMessages,
  }) => {
    const draft = 'Another blank draft'
    await switchAway(page, agentPanel, draft)
    await agentPanel.root.getByRole('button', { name: labels.newChat }).click()
    await deleteHeldPrompt(agentPanel)
    await expect(agentPanel.composer).toHaveText(draft)
    expect(postedMessages).toEqual([])
  })

  test('Create Skill keeps a skipped prompt alongside the suggestion', async ({
    page,
    agentPanel,
    openSkillsScreen,
    postedMessages,
  }) => {
    await switchAway(page, agentPanel)
    await openSkillsScreen()
    await agentPanel.root
      .getByRole('button', { name: labels.createWithAgent, exact: true })
      .click()
    await deleteHeldPrompt(agentPanel)
    await expect(agentPanel.composer).toHaveText(labels.createSkillPrompt)
    expect(postedMessages).toEqual([])
  })

  test('Edit Skill keeps a skipped prompt alongside the suggestion', async ({
    page,
    agentPanel,
    openSkillsScreen,
    postedMessages,
  }) => {
    await switchAway(page, agentPanel)
    await openSkillsScreen()
    await agentPanel.root
      .getByRole('button', {
        name: labels.skillOptions.replace('{name}', EXISTING_SKILL.name),
      })
      .click()
    await page.getByRole('menuitem', { name: labels.editWithAgent }).click()
    await deleteHeldPrompt(agentPanel)
    await expect(agentPanel.composer).toContainText(EXISTING_SKILL.name)
    expect(postedMessages).toEqual([])
  })
})
