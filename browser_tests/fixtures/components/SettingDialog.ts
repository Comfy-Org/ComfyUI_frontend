import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import { BaseDialog } from '@e2e/fixtures/components/BaseDialog'
import type { ContextMenu } from '@e2e/fixtures/components/ContextMenu'
import { KeybindingPanel } from '@e2e/fixtures/components/KeybindingPanel'
import type { CommandHelper } from '@e2e/fixtures/helpers/CommandHelper'
import type { SettingsHelper } from '@e2e/fixtures/helpers/SettingsHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { comfyExpect as expect } from '@e2e/fixtures/utils/customMatchers'
import type { Locator, Page } from '@playwright/test'

type ComfyPageHost = ComfyPageCore & {
  readonly command: CommandHelper
  readonly contextMenu: ContextMenu
  readonly settings: SettingsHelper
}

export class SettingDialog extends BaseDialog {
  public readonly categories: Locator
  public readonly contentArea: Locator
  public readonly extensionActionsButton: Locator
  public readonly keybindingPanel: KeybindingPanel
  public readonly leftPanel: Locator
  public readonly searchBox: Locator

  constructor(
    page: Page,
    public readonly comfyPage: ComfyPageHost,
  ) {
    super(page, TestIds.dialogs.settings)
    this.categories = this.root.locator('nav').getByRole('button')
    this.contentArea = this.root.getByRole('main')
    this.extensionActionsButton = this.contentArea
      .getByRole('columnheader')
      .getByRole('button', { name: 'More Options' })
    this.keybindingPanel = new KeybindingPanel(page, comfyPage)
    const searchField = page.getByPlaceholder(/Search/)
    this.searchBox = this.root.locator(searchField)
    this.leftPanel = this.root
      .getByRole('navigation')
      .filter({ has: searchField })
  }

  async open() {
    await this.comfyPage.command.executeCommand('Comfy.ShowSettingsDialog')
    await this.waitForVisible()
  }

  async openExtensionActions() {
    await this.category('Extension').click()
    await expect(this.extensionActionsButton).toHaveAttribute(
      'aria-haspopup',
      'menu',
    )
    await this.extensionActionsButton.click()
    await expect(
      this.comfyPage.contextMenu.menuItem('Enable Selected'),
    ).toBeVisible()
  }

  async selectLocale(locale: 'zh' | 'en' | 'sv') {
    await this.open()
    await this.category('Comfy').click()
    const select = this.root
      .locator('[data-setting-id="Comfy.Locale"]')
      .getByRole('combobox')
    await expect(select).toBeVisible()
    await select.click()
    await this.page
      .getByRole('option', {
        name: { zh: '中文', en: 'English', sv: 'Svenska' }[locale],
        exact: true
      })
      .click()
    await expect
      .poll(() => this.comfyPage.settings.getPersistedSetting('Comfy.Locale'))
      .toBe(locale)
    await this.root
      .getByRole('button', {
        name: /Close dialog|关闭对话框|Stäng dialogruta/i
      })
      .click()
    await this.waitForHidden()
  }

  /**
   * Set the value of a text setting
   * @param id - The id of the setting
   * @param value - The value to set
   */
  async setStringSetting(id: string, value: string) {
    const settingInputDiv = this.root.locator(`div[id="${id}"]`)
    await settingInputDiv.locator('input').fill(value)
  }

  /**
   * Toggle the value of a boolean setting
   * @param id - The id of the setting
   */
  async toggleBooleanSetting(id: string) {
    await this.root.locator(`button[role="switch"][id="${id}"]`).click()
  }

  async selectSetting(id: string, value: string) {
    await this.root
      .locator(`[data-setting-id="${id}"]`)
      .getByRole('combobox')
      .click()
    await this.page.getByRole('option', { name: value, exact: true }).click()
    await expect.poll(() => this.comfyPage.settings.getSetting(id)).toBe(value)
  }

  category(name: string, options: { exact?: boolean } = {}) {
    return this.root.locator('nav').getByRole('button', { name, ...options })
  }

  async goToAboutPanel() {
    const aboutButton = this.root.locator('nav').getByRole('button', {
      name: 'About',
    })
    await aboutButton.click()
    await this.page.locator('.about-container').waitFor()
  }
}
