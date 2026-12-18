import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'
import { TestIds } from '@e2e/fixtures/selectors'

async function classicSeedControlMode(comfyPage: ComfyPage) {
  const [sampler] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
  const control = await sampler.getWidgetByName('control_after_generate')
  return control.getValue()
}

async function classicSeedValue(comfyPage: ComfyPage) {
  const [sampler] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
  const seed = await sampler.getWidgetByName('seed')
  return String(await seed.getValue())
}

function vueSeedValue(comfyPage: ComfyPage) {
  const seed = comfyPage.vueNodes.getWidgetRowByLabel('KSampler', 'seed')
  return comfyPage.vueNodes.getInputNumberControls(seed).input.inputValue()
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
    seedValue: classicSeedValue,
    incremented: 'increment',
    fixed: 'fixed'
  },
  {
    name: 'Vue',
    tag: ['@widget', '@vue-nodes'],
    seedControlMode: vueSeedControlMode,
    seedValue: vueSeedValue,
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
      `sets random and sequential values without changing modes with ${renderer.name} nodes`,
      { tag: renderer.tag },
      async ({ comfyPage }) => {
        const panel = new PropertiesPanel(comfyPage.page)
        const seed = panel.valueControlRow('seed (KSampler)')
        const noise = panel.valueControlRow('noise_seed (RandomNoise)')
        await comfyPage.workflow.loadWorkflow('widgets/value_controls')
        await panel.open(comfyPage.actionbar.propertiesButton)

        await test.step('Assign consecutive seeds starting at 41', async () => {
          await panel.root
            .getByRole('button', { name: 'Set all values…' })
            .click()
          await comfyPage.page
            .getByRole('spinbutton', { name: 'Starting value' })
            .fill('41')
          await comfyPage.page
            .getByRole('button', { name: 'Sequential values' })
            .click()
          await expect(seed.getByRole('spinbutton')).toHaveValue('41')
          await expect(noise.getByRole('spinbutton')).toHaveValue('42')
          await expect(
            seed.getByTestId(TestIds.widgets.valueControl)
          ).toHaveAccessibleName('Randomize Value')
          await expect(
            noise.getByTestId(TestIds.widgets.valueControl)
          ).toHaveAccessibleName('Increment Value')
        })

        await test.step('Undo the whole sequence and redo it', async () => {
          await comfyPage.keyboard.undo()
          await expect(noise.getByRole('spinbutton')).toHaveValue('7')
          await expect(seed.getByRole('spinbutton')).toHaveValue(
            '156680208700286'
          )
          await comfyPage.keyboard.redo()
          await expect(seed.getByRole('spinbutton')).toHaveValue('41')
          await expect(noise.getByRole('spinbutton')).toHaveValue('42')
        })

        await test.step('Cancel the picker without changing values', async () => {
          await panel.root
            .getByRole('button', { name: 'Set all values…' })
            .click()
          await comfyPage.page
            .getByRole('spinbutton', { name: 'Starting value' })
            .fill('99')
          await comfyPage.page.keyboard.press('Escape')
          await expect(seed.getByRole('spinbutton')).toHaveValue('41')
        })

        await test.step('Randomize only the searched seed, then undo', async () => {
          await panel.searchWidgets('RandomNoise')
          await panel.root
            .getByRole('button', { name: 'Set targeted values…' })
            .click()
          await comfyPage.page
            .getByRole('button', { name: 'Random values' })
            .click()
          await expect(noise.getByRole('spinbutton')).not.toHaveValue('42')
          await expect(
            noise.getByTestId(TestIds.widgets.valueControl)
          ).toHaveAccessibleName('Increment Value')
          await panel.searchWidgets('')
          await expect(seed.getByRole('spinbutton')).toHaveValue('41')
          await comfyPage.keyboard.undo()
          await expect(noise.getByRole('spinbutton')).toHaveValue('42')
        })
      }
    )

    test(
      `edits controlled values and their modes from Workflow Overview with ${renderer.name} nodes`,
      { tag: renderer.tag },
      async ({ comfyPage }) => {
        const panel = new PropertiesPanel(comfyPage.page)
        const seed = panel.valueControlRow('seed (KSampler)')
        const noiseSeed = panel.valueControlRow('noise_seed (RandomNoise)')
        const seedMode = seed.getByTestId(TestIds.widgets.valueControl)
        const noiseSeedMode = noiseSeed.getByTestId(
          TestIds.widgets.valueControl
        )
        const setAll = panel.root.getByRole('button', { name: 'Set all to…' })
        await comfyPage.workflow.loadWorkflow('widgets/value_controls')

        await test.step('Open the properties panel', async () => {
          await panel.open(comfyPage.actionbar.propertiesButton)
          await expect(seedMode).toHaveAccessibleName('Randomize Value')
          await expect(noiseSeedMode).toHaveAccessibleName('Increment Value')
        })

        await test.step('Type 42 into seed (KSampler)', async () => {
          const seedInput = seed.getByRole('spinbutton')
          await seedInput.fill('42')
          await seedInput.press('Enter')
          await expect.poll(() => renderer.seedValue(comfyPage)).toBe('42')
        })

        await test.step('Set the mode of seed (KSampler) to Increment Value', async () => {
          await seedMode.click()
          await panel.valueControlMode('Increment Value').click()
          await expect(seedMode).toHaveAccessibleName('Increment Value')
          await expect
            .poll(() => renderer.seedControlMode(comfyPage))
            .toBe(renderer.incremented)
          await comfyPage.page.keyboard.press('Escape')
          await expect(panel.valueControlMode('Increment Value')).toBeHidden()
        })

        await test.step('Set all to Fixed Value', async () => {
          await setAll.click()
          await panel.valueControlMode('Fixed Value').click()
          await expect(seedMode).toHaveAccessibleName('Fixed Value')
          await expect(noiseSeedMode).toHaveAccessibleName('Fixed Value')
          await expect
            .poll(() => renderer.seedControlMode(comfyPage))
            .toBe(renderer.fixed)
          await comfyPage.page.keyboard.press('Escape')
          await expect(panel.valueControlMode('Fixed Value')).toBeHidden()
        })

        await test.step('Press Undo', async () => {
          await comfyPage.keyboard.undo()
          await expect(seedMode).toHaveAccessibleName('Increment Value')
          await expect(noiseSeedMode).toHaveAccessibleName('Increment Value')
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
