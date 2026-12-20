import type { Locator } from '@playwright/test'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

export async function openMoreOptions(comfyPage: ComfyPage): Promise<Locator> {
  await expect(comfyPage.selectionToolbox).toBeVisible()

  const moreOptionsBtn = comfyPage.selectionToolbox.getByRole('button', {
    name: 'More Options',
    exact: true,
  })
  await expect(moreOptionsBtn).toBeVisible()
  await moreOptionsBtn.click()

  const menu = comfyPage.page.getByRole('menu')
  await expect(menu.getByText('Copy', { exact: true })).toBeVisible()
  return menu
}

export async function openAlign(comfyPage: ComfyPage): Promise<void> {
  await expect(comfyPage.selectionToolbox).toBeVisible()
  await comfyPage.selectionToolbox
    .getByRole('button', { name: 'Align', exact: true })
    .click()
}
