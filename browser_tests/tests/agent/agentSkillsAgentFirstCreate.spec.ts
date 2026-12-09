import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentSkillsScreenTest as test,
  BUDGET_409_MESSAGE,
  EXISTING_SKILL
} from '@e2e/fixtures/agentSkillsScreenFixture'

test.describe(
  'Agent skills screen agent-first creation',
  { tag: ['@cloud', '@agent', '@ui'] },
  () => {
    test('opens a prefilled unsent chat in the same tab from the empty Skills screen', async ({
      page,
      agentPanel,
      workflowTabs,
      postedMessages,
      openSkillsScreen
    }) => {
      const initialTabCount = await workflowTabs.count()
      await openSkillsScreen()

      await expect(
        agentPanel.root.getByText(enMessages.agent.skillsEmptyTitle, {
          exact: true
        })
      ).toBeVisible()
      const emptyBodyText = enMessages.agent.skillsEmptyBody.replace(
        '{phrase}',
        enMessages.agent.skillsEmptyPhrase
      )
      await expect(
        agentPanel.root.getByText(emptyBodyText, { exact: true })
      ).toBeVisible()
      await expect(
        agentPanel.root.getByText(enMessages.agent.skillsEmptyPhrase, {
          exact: true
        })
      ).toBeVisible()
      await expect(
        agentPanel.root.getByRole('heading', {
          name: enMessages.agent.yourSkills,
          exact: true
        })
      ).toHaveCount(0)

      const createButton = agentPanel.root.getByRole('button', {
        name: enMessages.agent.createWithAgent,
        exact: true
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
        restoredThread: true
      })

      test('opens a new blank chat in the same tab with the prefilled composer from the header button', async ({
        agentPanel,
        workflowTabs,
        postedMessages,
        openSkillsScreen
      }) => {
        const initialTabCount = await workflowTabs.count()
        await openSkillsScreen()

        await expect(
          agentPanel.root.getByRole('heading', {
            name: enMessages.agent.yourSkills,
            exact: true
          })
        ).toBeVisible()
        await expect(
          agentPanel.root.getByRole('button', {
            name: EXISTING_SKILL.name,
            exact: true
          })
        ).toBeVisible()
        await expect(agentPanel.root.getByText(/\bbytes\b/i)).toHaveCount(0)

        const createButton = agentPanel.root.getByRole('button', {
          name: enMessages.agent.createWithAgent,
          exact: true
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
        publishConflictMessage: BUDGET_409_MESSAGE
      })

      test('renders the neutral title, verbatim server message, and hint', async ({
        agentPanel,
        openSkillsScreen
      }) => {
        await openSkillsScreen()

        await agentPanel.root
          .getByRole('button', { name: EXISTING_SKILL.name, exact: true })
          .click()
        await expect(
          agentPanel.root.getByRole('heading', {
            name: enMessages.agent.editSkill,
            exact: true
          })
        ).toBeVisible()

        const nameInput = agentPanel.root.getByRole('textbox', {
          name: enMessages.agent.skillName,
          exact: true
        })
        await expect(nameInput).toBeDisabled()

        const instructions = agentPanel.root.getByRole('textbox', {
          name: enMessages.agent.skillInstructions,
          exact: true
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
          agentPanel.root.getByText('42 bytes', { exact: true })
        ).toBeInViewport()
        await expect(instructions).toHaveValue(
          'Keep the horizon level and use warm light.'
        )
      })
    })
  }
)
