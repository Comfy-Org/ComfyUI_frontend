import assert from 'node:assert/strict'

import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe('Agent debug log', { tag: ['@cloud', '@agent', '@ui'] }, () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('Comfy.Agent.CrdtDevPanel.open', 'true')
    })
    await bootAgentApp(page, true, {
      features: { 'Comfy.Agent.CrdtDebug': true },
    })
  })

  test(
    'lets a tester select and clear the node materialization filter',
    {
      annotation: {
        type: 'regression',
        description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/17519',
      },
    },
    async ({ page }) => {
      await new AgentPanel(page).open()
      await page.getByTestId('crdt-dev-panel-tab-log').click()

      const filter = page.getByTestId('crdt-dev-panel-filter')
      await filter.click()
      await expect(filter).toHaveAttribute('aria-controls', /.+/)
      const listboxId = await filter.getAttribute('aria-controls')
      assert.ok(listboxId)
      const listbox = page.locator(`[id="${listboxId}"]`)
      await expect(listbox).toBeVisible()
      await listbox
        .getByRole('option', { name: 'agent_node_adapters_materialized' })
        .click()
      await expect(filter).toContainText('agent_node_adapters_materialized')
      await expect(listbox).toHaveCount(0)

      await filter.click()
      await page
        .getByRole('option', { name: enMessages.agent.crdtDevPanel.allKinds })
        .click()
      await expect(filter).toContainText(enMessages.agent.crdtDevPanel.allKinds)
    },
  )
})
