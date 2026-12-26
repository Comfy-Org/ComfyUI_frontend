import { readFile } from 'node:fs/promises'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { addPackNode } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { TestIds } from '@e2e/fixtures/selectors'
import type { Locator } from '@playwright/test'

export async function exportWorkflowPng(comfyPage: ComfyPage) {
  const { page } = comfyPage
  const openSubmenu = async (parent: Locator, label: string) => {
    await parent.getByRole('menuitem', { name: label, exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    const submenu = page.getByRole('menu', { name: label, exact: true })
    await expect(submenu).toBeVisible()
    return submenu
  }
  await comfyPage.settings.setSetting('Comfy.PromptFilename', false)
  await comfyPage.canvasOps.rightClick(750, 160)
  await page.mouse.move(0, 0)
  const canvasMenu = comfyPage.contextMenu.ariaMenu.first()
  const imageMenu = await openSubmenu(canvasMenu, 'Workflow Image')
  const exportMenu = await openSubmenu(imageMenu, 'Export')
  const download = page.waitForEvent('download')
  await exportMenu.getByRole('menuitem', { name: 'png', exact: true }).focus()
  await page.keyboard.press('Enter')
  const file = await (await download).path()
  return readFile(file)
}

export async function textAreaOf(comfyPage: ComfyPage, nodeId: NodeId) {
  if (comfyPage.isVueNodes)
    return comfyPage.vueNodes.getNodeLocator(nodeId).locator('textarea')
  const index = await comfyPage.page.evaluate((id) => {
    const node = window.app!.graph.getNodeById(id)!
    const widget = node.widgets!.find((w) => w.name === 'text')!
    const element: unknown = Reflect.get(widget, 'inputEl')
    return element instanceof HTMLTextAreaElement
      ? [...document.querySelectorAll('textarea')].indexOf(element)
      : -1
  }, nodeId)
  expect(index, 'CLIPTextEncode text widget has a textarea').toBeGreaterThan(-1)
  return comfyPage.page.locator('textarea').nth(index)
}

const PRESET_TEXT = 'PresetText|pysssss'
export const MISSING_PRESET = 'n2a missing preset'

/**
 * Adds a Preset Text set to a preset that does not exist, feeding a CLIP Text
 * Encode.
 */
export async function addPresetTextWithMissingPreset(comfyPage: ComfyPage) {
  const presetId = await addPackNode(
    comfyPage,
    PRESET_TEXT,
    [100, 200],
    [260, 90],
  )
  const encodeId = await addPackNode(
    comfyPage,
    'CLIPTextEncode',
    [500, 200],
    [400, 200],
  )
  await comfyPage.page.evaluate(
    ({ presetId, encodeId, preset }) => {
      const graph = window.app!.graph
      const presetNode = graph.getNodeById(presetId)!
      const encode = graph.getNodeById(encodeId)!
      presetNode.connect(0, encode, encode.findInputSlot('text'))
      presetNode.widgets![0].value = preset
      window.app!.canvas.setDirty(true, true)
    },
    { presetId, encodeId, preset: MISSING_PRESET },
  )
  await comfyPage.nextFrame()
  return { presetId, encodeId }
}

/** Queues through the app and opens the Errors panel from the error overlay. */
export async function queueAndOpenErrors(comfyPage: ComfyPage) {
  await comfyPage.command.executeCommand('Comfy.QueuePrompt')
  await comfyPage.page
    .getByTestId(TestIds.dialogs.errorOverlay)
    .getByTestId(TestIds.dialogs.errorOverlaySeeErrors)
    .click()
  return comfyPage.page.getByTestId(TestIds.propertiesPanel.root)
}
