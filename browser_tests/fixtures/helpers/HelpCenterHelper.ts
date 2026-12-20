import type { Locator, Page, Route } from '@playwright/test'

import type { components } from '@comfyorg/registry-types'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'

type ReleaseNote = components['schemas']['ReleaseNote']

type HelpMenuItemKey =
  | 'feedback'
  | 'help'
  | 'docs'
  | 'discord'
  | 'github'
  | 'manager'
  | 'update-comfyui'
  | 'more'

export class HelpCenterHelper {
  public readonly button: Locator
  public readonly popup: Locator
  public readonly backdrop: Locator
  public readonly whatsNewSection: Locator

  constructor(public readonly page: Page) {
    this.button = page.getByTestId(TestIds.helpCenter.button)
    this.popup = page.getByTestId(TestIds.helpCenter.popup)
    this.backdrop = page.getByTestId(TestIds.helpCenter.backdrop)
    this.whatsNewSection = page.getByTestId(TestIds.dialogs.whatsNewSection)
  }

  menuItem(key: HelpMenuItemKey): Locator {
    return this.page.getByTestId(TestIds.helpCenter.menuItem(key))
  }

  releaseItem(version: string): Locator {
    return this.page.getByTestId(TestIds.helpCenter.releaseItem(version))
  }

  get releaseItems(): Locator {
    return this.whatsNewSection.locator('[data-testid^="help-release-item-"]')
  }

  async open(): Promise<void> {
    await this.button.waitFor({ state: 'visible' })
    await this.button.click()
    await this.popup.waitFor({ state: 'visible' })
  }

  async closeViaBackdrop(): Promise<void> {
    await this.backdrop.click()
    await this.popup.waitFor({ state: 'hidden' })
  }

  async toggle(): Promise<void> {
    await this.button.click()
  }

  async mockReleases(releases: ReleaseNote[] = []): Promise<void> {
    await this.page.route('**/releases**', async (route: Route) => {
      const url = route.request().url()
      if (
        url.includes('api.comfy.org') ||
        url.includes('stagingapi.comfy.org')
      ) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(releases),
        })
      } else {
        await route.fallback()
      }
    })
  }

  async stubSupportPage(): Promise<void> {
    await this.page
      .context()
      .route('https://comfysupport.portal.usepylon.com/**', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html></html>',
        }),
      )
  }

  async stubDocsPage(): Promise<void> {
    await this.page
      .context()
      .route('https://docs.comfy.org/**', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html></html>',
        }),
      )
  }

  async stubExternalPages(): Promise<void> {
    for (const pattern of [
      'https://comfy.org/**',
      'https://github.com/**',
      'https://discord.com/invite/comfyorg',
    ]) {
      await this.page.context().route(pattern, (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html></html>',
        }),
      )
    }
  }
}

export async function waitForPopup(
  page: Page,
  action: () => Promise<void>,
): Promise<URL> {
  const popupPromise = page.waitForEvent('popup')
  await action()
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded')
  const url = new URL(popup.url())
  await popup.close()
  return url
}

export function createMockRelease(
  overrides: Partial<ReleaseNote> = {},
): ReleaseNote {
  return {
    id: 1,
    project: 'comfyui',
    version: '0.3.44',
    attention: 'medium',
    content: '## New Features\n\n- Added awesome feature',
    published_at: new Date().toISOString(),
    ...overrides,
  }
}

export const helpCenterFixture = comfyPageFixture.extend<{
  helpCenter: HelpCenterHelper
}>({
  helpCenter: async ({ comfyPage }, use) => {
    await use(new HelpCenterHelper(comfyPage.page))
  },
})
