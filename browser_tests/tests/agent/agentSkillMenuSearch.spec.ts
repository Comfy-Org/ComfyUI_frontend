import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  agentSkillSearchTest as test,
  LOADER_SKILL,
  SAMPLER_SKILL,
} from '@e2e/fixtures/agentSkillSearchFixture'

test.describe(
  'Agent skill menu search',
  { tag: ['@cloud', '@agent', '@ui'] },
  () => {
    test('finds a skill despite swapped letters and lists every skill for a bare slash', async ({
      page,
      agentPanel,
    }) => {
      const menu = page.getByRole('menu', {
        name: enMessages.agent.skills,
        exact: true,
      })
      const loader = menu.getByRole('menuitem', {
        name: LOADER_SKILL,
        exact: true,
      })
      const sampler = menu.getByRole('menuitem', {
        name: SAMPLER_SKILL,
        exact: true,
      })
      await agentPanel.open()

      await test.step('A transposed query keeps only the matching skill', async () => {
        await agentPanel.composer.fill('/laoder')
        await expect(loader).toBeVisible()
        await expect(sampler).toBeHidden()
      })

      await test.step('A bare slash lists every skill', async () => {
        await agentPanel.composer.fill('/')
        await expect(loader).toBeVisible()
        await expect(sampler).toBeVisible()
      })
    })
  },
)
