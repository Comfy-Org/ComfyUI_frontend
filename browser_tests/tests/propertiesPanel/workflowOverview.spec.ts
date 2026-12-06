import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'

async function classicSeedControlMode(comfyPage: ComfyPage) {
  const [sampler] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
  const control = await sampler.getWidgetByName('control_after_generate')
  return control.getValue()
}

function vueSeedControlMode(comfyPage: ComfyPage) {
  const seed = comfyPage.vueNodes.getWidgetRowByLabel('KSampler', 'seed')
  return comfyPage.vueNodes
    .getInputNumberControls(seed)
    .valueControl.getAttribute('aria-label')
}

const RENDERERS = [
  {
    name: 'classic',
    tag: ['@widget'],
    seedControlMode: classicSeedControlMode,
    incremented: 'increment',
    fixed: 'fixed'
  },
  {
    name: 'Vue',
    tag: ['@widget', '@vue-nodes'],
    seedControlMode: vueSeedControlMode,
    incremented: 'Increment Value',
    fixed: 'Fixed Value'
  }
]

test.describe('Properties panel - Workflow Overview', () => {
  let panel: PropertiesPanel

  test.beforeEach(async ({ comfyPage }) => {
    panel = new PropertiesPanel(comfyPage.page)
    await comfyPage.actionbar.propertiesButton.click()
    await expect(panel.root).toBeVisible()
  })

  test('should show "Workflow Overview" title when nothing is selected', async () => {
    await expect(panel.panelTitle).toContainText('Workflow Overview')
  })

  test('should show Parameters, Nodes, and Settings tabs', async () => {
    await expect(panel.getTab('Parameters')).toBeVisible()
    await expect(panel.getTab('Nodes')).toBeVisible()
    await expect(panel.getTab('Settings')).toBeVisible()
  })

  test('should not show Info tab when nothing is selected', async () => {
    await expect(panel.getTab('Info')).toBeHidden()
  })

  test('should switch to Nodes tab and list all workflow nodes', async ({
    comfyPage
  }) => {
    await panel.switchToTab('Nodes')
    await expect.poll(() => comfyPage.nodeOps.getNodeCount()).toBeGreaterThan(0)
    await expect(panel.contentArea.locator('text=KSampler')).toBeVisible()
  })

  test('should filter nodes by search in Nodes tab', async () => {
    await panel.switchToTab('Nodes')
    await panel.searchWidgets('KSampler')
    await expect(panel.contentArea.getByText('KSampler').first()).toBeVisible()
  })

  test('should switch to Settings tab and show global settings', async () => {
    await panel.switchToTab('Settings')
    await expect(panel.viewAllSettingsButton).toBeVisible()
  })

  test('should show "View all settings" button', async () => {
    await panel.switchToTab('Settings')
    await expect(panel.viewAllSettingsButton).toBeVisible()
  })

  test('should show Nodes section with toggles', async () => {
    await panel.switchToTab('Settings')
    await expect(
      panel.contentArea.getByRole('button', { name: 'NODES' })
    ).toBeVisible()
  })

  test('should show Canvas section with grid settings', async () => {
    await panel.switchToTab('Settings')
    await expect(panel.contentArea.getByText('Canvas')).toBeVisible()
  })

  test('should show Connection Links section', async () => {
    await panel.switchToTab('Settings')
    await expect(panel.contentArea.getByText('Connection Links')).toBeVisible()
  })
})

test.describe('Properties panel - Value controls', () => {
  for (const renderer of RENDERERS) {
    test(
      `sets control modes from Workflow Overview with ${renderer.name} nodes`,
      { tag: renderer.tag },
      async ({ comfyPage }) => {
        const panel = new PropertiesPanel(comfyPage.page)
        const seedMode = panel.root.getByRole('combobox', {
          name: 'Control mode for seed (KSampler)'
        })
        const noiseSeedMode = panel.root.getByRole('combobox', {
          name: 'Control mode for noise_seed (RandomNoise)'
        })
        const setAllFixed = panel.root.getByRole('button', {
          name: 'Set all to fixed'
        })
        await comfyPage.workflow.loadWorkflow('widgets/value_controls')

        await test.step('Open the properties panel', async () => {
          await panel.open(comfyPage.actionbar.propertiesButton)
          await expect(seedMode).toHaveText('Randomize Value')
          await expect(noiseSeedMode).toHaveText('Increment Value')
        })

        await test.step('Set Control mode for seed (KSampler) to Increment Value', async () => {
          await seedMode.click()
          await comfyPage.page
            .getByRole('option', { name: 'Increment Value' })
            .click()
          await expect
            .poll(() => renderer.seedControlMode(comfyPage))
            .toBe(renderer.incremented)
        })

        await test.step('Click Set all to fixed', async () => {
          await setAllFixed.click()
          await expect(seedMode).toHaveText('Fixed Value')
          await expect(noiseSeedMode).toHaveText('Fixed Value')
          await expect(setAllFixed).toBeDisabled()
          await expect
            .poll(() => renderer.seedControlMode(comfyPage))
            .toBe(renderer.fixed)
        })

        await test.step('Press Undo', async () => {
          await comfyPage.keyboard.undo()
          await expect(seedMode).toHaveText('Increment Value')
          await expect(noiseSeedMode).toHaveText('Increment Value')
          await expect
            .poll(() => renderer.seedControlMode(comfyPage))
            .toBe(renderer.incremented)
        })

        await test.step('Click Locate noise_seed (RandomNoise)', async () => {
          const noise = await comfyPage.nodeOps.getNodeRefById(10)
          await expect
            .poll(
              () => comfyPage.canvasOps.isNodeInView(noise.id, panel.root),
              { message: 'RandomNoise starts outside the visible canvas' }
            )
            .toBe(false)
          await panel.root
            .getByRole('button', { name: 'Locate noise_seed (RandomNoise)' })
            .click()
          await expect
            .poll(() => comfyPage.canvasOps.isNodeInView(noise.id, panel.root))
            .toBe(true)
        })
      }
    )
  }
})
