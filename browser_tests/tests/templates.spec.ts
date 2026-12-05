import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { getWav } from '@e2e/fixtures/components/AudioPreview'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  hasElementFlashed,
  trackElementFlash
} from '@e2e/fixtures/utils/flashDetector'
import type { WorkflowTemplates } from '@comfyorg/api-client/templateTypes'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'

async function checkTemplateFileExists(
  page: Page,
  filename: string
): Promise<boolean> {
  const response = await page.request.head(
    new URL(`/templates/${filename}`, page.url()).toString()
  )
  return response.ok()
}

test.describe('Templates', { tag: ['@slow', '@workflow'] }, () => {
  test.beforeEach(async ({ context }) => {
    await context.route(
      'https://comfyanonymous.github.io/ComfyUI_examples/',
      (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    )
  })

  test('should have a JSON workflow file for each template', async ({
    comfyPage
  }) => {
    test.slow()
    const templates = await comfyPage.templates.getAllTemplates()
    for (const template of templates) {
      const exists = await checkTemplateFileExists(
        comfyPage.page,
        `${template.name}.json`
      )
      expect(exists, `Missing workflow: ${template.name}`).toBe(true)
    }
  })

  test('Can load template workflows', async ({ comfyPage }) => {
    await comfyPage.menu.workflowsTab.open()
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await comfyPage.expectNodeCount(0)

    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    await expect(comfyPage.templates.content).toBeVisible()

    await comfyPage.page.getByRole('button', { name: 'Popular' }).click()
    const firstPopularTemplate = comfyPage.templates.allTemplateCards.first()
    await expect(firstPopularTemplate).toBeVisible()
    await firstPopularTemplate.click()
    await comfyPage.page
      .getByRole('button', { name: 'Just open', exact: true })
      .click()
    await expect(comfyPage.templates.content).toBeHidden()

    await comfyPage.expectNodeCountMinimum(1)
  })

  test.describe('first-time user', () => {
    test.use({ initialSettings: { 'Comfy.TutorialCompleted': false } })

    test('dialog should open Popular for first-time users', async ({
      comfyPage
    }) => {
      await expect(comfyPage.templates.content).toBeVisible()
      await expect(
        comfyPage.page.getByRole('heading', { name: 'Popular', exact: true })
      ).toBeVisible()
      await comfyPage.page.getByRole('button', { name: 'Filters' }).click()
      await expect(
        comfyPage.page
          .getByRole('combobox', { name: 'Sort by' })
          .filter({ visible: true })
      ).toHaveText('Popular')
    })

    test('only the first open lands on Popular, later opens and sessions land on All Templates sorted by Newest', async ({
      comfyPage
    }) => {
      const dialog = comfyPage.templatesDialog

      await test.step('first open lands on Popular', async () => {
        await expect(dialog.filterByHeading('Popular')).toBeVisible()
        await expect
          .poll(() =>
            comfyPage.settings.getSetting('Comfy.Templates.HasOpenedLibrary')
          )
          .toBe(true)
      })

      await test.step('reopening in the same session lands on All Templates + Newest', async () => {
        await comfyPage.page.keyboard.press('Escape')
        await expect(comfyPage.templates.content).toBeHidden()
        await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
        await expect(dialog.filterByHeading('All Templates')).toBeVisible()
        await dialog.openFilters()
        await expect(dialog.sortSelect).toHaveText('Newest')
      })

      await test.step('a later session where the user still counts as new lands on All Templates + Newest', async () => {
        await comfyPage.settings.setSetting('Comfy.TutorialCompleted', false)
        await comfyPage.page.evaluate(() => {
          for (const key of Object.keys(localStorage)) {
            if (key.startsWith('Comfy.Workflow.')) localStorage.removeItem(key)
          }
        })
        await comfyPage.workflow.reloadAndWaitForApp()
        await expect(comfyPage.templates.content).toBeVisible()
        await expect(dialog.filterByHeading('All Templates')).toBeVisible()
        await dialog.openFilters()
        await expect(dialog.sortSelect).toHaveText('Newest')
      })

      await test.step('that session still counts the user as new, so only the opened-library flag keeps Popular away', async () => {
        await comfyPage.page.keyboard.press('Escape')
        await expect(comfyPage.templates.content).toBeHidden()
        await comfyPage.settings.setSetting(
          'Comfy.Templates.HasOpenedLibrary',
          false
        )
        await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
        await expect(dialog.filterByHeading('Popular')).toBeVisible()
      })

      await expect
        .poll(() => comfyPage.settings.getSetting('Comfy.Templates.SortBy'))
        .toBe('newest')
    })
  })

  test('a returning user who never completed the tutorial never lands on Popular, even after their drafts are cleared', async ({
    comfyPage
  }) => {
    const dialog = comfyPage.templatesDialog

    await test.step('a returning user with saved work and no tutorial flag reloads', async () => {
      await comfyPage.workflow.loadWorkflow('default')
      await comfyPage.workflow.waitForDraftPersisted()
      await comfyPage.settings.setSetting('Comfy.TutorialCompleted', false)
      await comfyPage.settings.setSetting(
        'Comfy.Templates.HasOpenedLibrary',
        false
      )
      await comfyPage.workflow.reloadAndWaitForApp()
      await expect(comfyPage.templates.content).toBeHidden()
      await expect
        .poll(() =>
          comfyPage.settings.getPersistedSetting(
            'Comfy.Templates.HasOpenedLibrary'
          )
        )
        .toBe(true)
      expect(
        await comfyPage.settings.getSetting('Comfy.TutorialCompleted'),
        'only the templates flag is recorded, so Getting Started eligibility is untouched'
      ).toBe(false)
    })

    await test.step('signing out clears their workflow storage; the next session opens All Templates sorted by Newest', async () => {
      await comfyPage.page.evaluate(() => {
        for (const storage of [localStorage, sessionStorage]) {
          for (const key of Object.keys(storage)) {
            if (key.startsWith('Comfy.Workflow.')) storage.removeItem(key)
          }
        }
      })
      await comfyPage.workflow.reloadAndWaitForApp()
      await expect(comfyPage.templates.content).toBeVisible()
      await expect(dialog.filterByHeading('All Templates')).toBeVisible()
      await dialog.openFilters()
      await expect(dialog.sortSelect).toHaveText('Newest')
    })
  })

  test("dialog should preserve a returning user's Popular sort", async ({
    comfyPage
  }) => {
    await comfyPage.settings.setSetting('Comfy.TutorialCompleted', true)
    await comfyPage.settings.setSetting('Comfy.Templates.SortBy', 'popular')

    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')

    await expect(comfyPage.templates.content).toBeVisible()
    await expect(
      comfyPage.page.getByRole('heading', {
        name: 'All Templates',
        exact: true
      })
    ).toBeVisible()
    await comfyPage.templatesDialog.openFilters()
    await expect(
      comfyPage.templatesDialog.getCombobox('Sort by').filter({ visible: true })
    ).toHaveText('Popular')
    await expect
      .poll(() => comfyPage.settings.getSetting('Comfy.Templates.SortBy'))
      .toBe('popular')
  })

  test.describe('with a saved sort preference', () => {
    test.use({
      initialSettings: {
        'Comfy.TutorialCompleted': true,
        'Comfy.Templates.SortBy': 'alphabetical'
      }
    })

    test('visiting the Popular category does not overwrite the saved sort', async ({
      comfyPage
    }) => {
      await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
      await expect(comfyPage.templates.content).toBeVisible()

      const dialog = comfyPage.templatesDialog
      await dialog.openFilters()
      await expect(dialog.sortSelect).toHaveText('A → Z')

      await dialog.navItem('Popular').click()
      await expect(dialog.sortSelect).toHaveText('Popular')

      await dialog.navItem('All Templates').click()
      await expect(dialog.sortSelect).toHaveText('A → Z')
      await expect
        .poll(() => comfyPage.settings.getSetting('Comfy.Templates.SortBy'))
        .toBe('alphabetical')
    })
  })

  test.describe('first-time shared workflow', () => {
    test.use({
      initialSettings: { 'Comfy.TutorialCompleted': false },
      initialUrl: '/?share=test-share-id'
    })

    test.beforeEach(async ({ page }) => {
      await page.route(
        '**/workflows/published/test-share-id',
        async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              share_id: 'test-share-id',
              workflow_id: 'wf-1',
              name: 'Shared Workflow',
              listed: true,
              publish_time: new Date().toISOString(),
              workflow_json: {
                version: 0.4,
                nodes: [],
                links: [],
                groups: [],
                config: {},
                extra: {}
              },
              assets: []
            })
          })
        }
      )
    })

    test('dialog should not be shown when first-time user opens a shared workflow link', async ({
      comfyPage
    }) => {
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.openSharedWorkflowTitle)
      ).toBeVisible()

      await expect(comfyPage.templates.content).toBeHidden()
    })
  })

  test('Uses proper locale files for templates', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting('Comfy.Locale', 'fr')

    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')

    const dialog = comfyPage.templatesDialog.filterByHeading('Modèles')
    await expect(dialog).toBeVisible()

    // Validate that French-localized strings from the templates index are rendered
    await expect(
      dialog.getByRole('heading', { name: 'Modèles', exact: true })
    ).toBeVisible()
    await expect(
      dialog.getByRole('button', { name: 'Tous les modèles', exact: true })
    ).toBeVisible()

    // Ensure the English fallback copy is not shown anywhere
    await expect(
      comfyPage.page.getByText('All Templates', { exact: true })
    ).toHaveCount(0)
  })

  test('Falls back to English templates when locale file not found', async ({
    comfyPage
  }) => {
    // Pick a shipped LTR locale and simulate its template index returning 404.
    // (Previously this test used 'de', but unsupported locales are now
    // clamped to 'en' at boot so they never hit the template fallback path.
    // 'fa' would also work but flips document.dir to rtl, which can leak
    // into adjacent specs in the same worker.)
    const locale = 'tr'

    await comfyPage.page.route(
      `**/templates/index.${locale}.json`,
      async (route) => {
        await route.fulfill({
          status: 404,
          headers: { 'Content-Type': 'text/plain' },
          body: 'Not Found'
        })
      }
    )

    await comfyPage.settings.setSetting('Comfy.Locale', locale)

    const localeRequestPromise = comfyPage.page.waitForRequest(
      `**/templates/index.${locale}.json`
    )
    const englishRequestPromise = comfyPage.page.waitForRequest(
      '**/templates/index.json'
    )

    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    await expect(comfyPage.templates.content).toBeVisible()

    const localeRequest = await localeRequestPromise
    const englishRequest = await englishRequestPromise

    expect(localeRequest.url()).toContain(`templates/index.${locale}.json`)
    expect(englishRequest.url()).toContain('templates/index.json')

    // Assert on rendered content, not just the container — the container
    // testid is present even when the dialog body is empty, which would let
    // a regression where the fallback fetch succeeds but no cards render
    // pass silently.
    await expect(comfyPage.templates.allTemplateCards.first()).toBeVisible()
  })

  test('template cards are dynamically sized and responsive', async ({
    comfyPage
  }) => {
    // Open templates dialog
    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    await comfyPage.templates.content.waitFor({ state: 'visible' })

    const templateGrid = comfyPage.page.getByTestId(
      'template-workflows-content'
    )
    const nav = comfyPage.page.locator(
      'header[data-component-id="LeftPanelHeader"]'
    )

    await comfyPage.templates.expectMinimumCardCount(1)
    await expect(templateGrid).toBeVisible()
    await expect(nav).toBeVisible() // Nav should be visible at desktop size

    const mobileSize = { width: 640, height: 800 }
    await comfyPage.page.setViewportSize(mobileSize)
    await comfyPage.templates.expectMinimumCardCount(1)
    await expect(templateGrid).toBeVisible()
    // Nav header is clipped by overflow-hidden parent at mobile size
    await expect(nav).not.toBeInViewport()

    const tabletSize = { width: 1024, height: 800 }
    await comfyPage.page.setViewportSize(tabletSize)
    await comfyPage.templates.expectMinimumCardCount(1)
    await expect(templateGrid).toBeVisible()
    await expect(nav).toBeVisible() // Nav should be visible at tablet size
  })

  test(
    'select components in filter bar render correctly',
    { tag: '@screenshot' },
    async ({ comfyPage }) => {
      await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
      await expect(comfyPage.templates.content).toBeVisible()

      // Selects collapse behind a toggle at narrow container widths
      await comfyPage.templatesDialog.openFilters()

      const sortBySelect = comfyPage.templatesDialog.getCombobox(/Sort/)
      await expect(sortBySelect).toBeVisible()

      const filterBar = comfyPage.templatesDialog.filterBar
      await expect(filterBar).toBeVisible()
      await expectElementScreenshot(
        filterBar,
        'template-filter-bar-select-components.png',
        { mask: [comfyPage.toast.visibleToasts] }
      )
    }
  )

  test(
    'template cards display overlay tags correctly',
    { tag: '@screenshot' },
    async ({ comfyPage }) => {
      await comfyPage.page.route('**/templates/index.json', async (route) => {
        const response = [
          {
            moduleName: 'default',
            title: 'Test Templates',
            type: 'image',
            templates: [
              {
                name: 'tagged-template',
                title: 'Tagged Template',
                mediaType: 'image',
                mediaSubtype: 'webp',
                description: 'A template with tags.',
                tags: ['Relight', 'Image Edit']
              },
              {
                name: 'no-tags',
                title: 'No Tags',
                mediaType: 'image',
                mediaSubtype: 'webp',
                description: 'A template without tags.'
              }
            ]
          }
        ]
        await route.fulfill({
          status: 200,
          body: JSON.stringify(response),
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store'
          }
        })
      })

      await comfyPage.page.route('**/templates/**.webp', async (route) => {
        await route.fulfill({
          status: 200,
          path: 'browser_tests/assets/example.webp',
          headers: {
            'Content-Type': 'image/webp',
            'Cache-Control': 'no-store'
          }
        })
      })

      await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
      await expect(comfyPage.templates.content).toBeVisible()

      const taggedCard = comfyPage.page.getByTestId(
        TestIds.templates.workflowCard('tagged-template')
      )
      await expect(taggedCard).toBeVisible()
      await expect(taggedCard.getByText('Relight')).toBeVisible()
      await expect(taggedCard.getByText('Image Edit')).toBeVisible()

      const templateGrid = comfyPage.page.getByTestId(TestIds.templates.content)
      await expectElementScreenshot(
        templateGrid,
        'template-cards-with-overlay-tags.png'
      )
    }
  )

  test('overflow tag disclosure opens on hover, focus, and tap without loading the workflow', async ({
    comfyPage
  }) => {
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await comfyPage.expectNodeCount(0)

    await comfyPage.page.route('**/templates/index.json', async (route) => {
      const response: WorkflowTemplates[] = [
        {
          moduleName: 'default',
          title: 'Test Templates',
          type: 'image',
          templates: [
            {
              name: 'many-tags',
              title: 'Many Tags',
              mediaType: 'image',
              mediaSubtype: 'webp',
              description: 'A template with more tags than fit.',
              tags: ['Relight', 'Image Edit', 'Upscale', 'Inpaint']
            }
          ]
        }
      ]
      await route.fulfill({
        status: 200,
        body: JSON.stringify(response),
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        }
      })
    })

    await comfyPage.page.route('**/templates/**.webp', async (route) => {
      await route.fulfill({
        status: 200,
        path: 'browser_tests/assets/example.webp',
        headers: {
          'Content-Type': 'image/webp',
          'Cache-Control': 'no-store'
        }
      })
    })

    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    await expect(comfyPage.templates.content).toBeVisible()

    const card = comfyPage.page.getByTestId(
      TestIds.templates.workflowCard('many-tags')
    )
    await expect(card).toBeVisible()

    const overflow = card.getByRole('button', { name: 'Upscale, Inpaint' })
    const tooltips = new Tooltip(comfyPage.page)
    const disclosure = tooltips.named('Upscale, Inpaint')
    const surface = tooltips.surface(disclosure)

    // toBeVisible() misses occlusion; assert the bubble is the top element at
    // its centre so it can't regress behind the z-1702 dialog. Await the open
    // state first so the hit-test doesn't race the enter animation.
    const expectOnTop = async () => {
      await expect(surface).toHaveAttribute('data-state', /-open$/)
      await expect
        .poll(() =>
          surface.evaluate((el) => {
            const r = el.getBoundingClientRect()
            if (r.width === 0 || r.height === 0) return false
            // Tooltip content ignores the pointer; let the hit test see it.
            el.style.pointerEvents = 'auto'
            try {
              const top = document.elementFromPoint(
                r.x + r.width / 2,
                r.y + r.height / 2
              )
              return !!top && el.contains(top)
            } finally {
              el.style.pointerEvents = ''
            }
          })
        )
        .toBe(true)
    }

    // Hover reveals the hidden tags (and the bubble is not occluded).
    await overflow.hover()
    await expect(disclosure).toHaveText('Upscale, Inpaint')
    await expectOnTop()
    await comfyPage.page.mouse.move(0, 0)
    await expect(disclosure).toBeHidden()

    await overflow.focus()
    await expect(disclosure).toBeVisible()
    await expectOnTop()
    await comfyPage.page.keyboard.press('Escape')
    await expect(disclosure).toBeHidden()

    // Tap/click reveals the hidden tags and must NOT load the workflow.
    await overflow.click()
    await expect(disclosure).toBeVisible()
    await expectOnTop()
    await expect(comfyPage.templates.content).toBeVisible()
    await comfyPage.expectNodeCount(0)
  })

  test('Can open associated tutorial', async ({ comfyPage }) => {
    const tutorialUrl = 'https://comfyanonymous.github.io/ComfyUI_examples/'
    await comfyPage.page.route('**/templates/index.json', async (route) => {
      const response = [
        {
          moduleName: 'default',
          title: 'Test Templates',
          type: 'image',
          templates: [
            {
              name: 'template-with-tutorial',
              title: 'Template with a tutorial',
              mediaType: 'audio',
              mediaSubtype: 'wav',
              description: 'This template has a tutorial',
              tutorialUrl
            }
          ]
        }
      ]
      await route.fulfill({
        status: 200,
        body: JSON.stringify(response),
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        }
      })
    })

    await comfyPage.page.route('**/templates/**.wav', async (route) => {
      await route.fulfill({
        status: 200,
        body: getWav(),
        headers: {
          'Content-Type': 'image/x-wav',
          'Cache-Control': 'no-store'
        }
      })
    })
    await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
    const card = comfyPage.page.getByTestId(
      'template-workflow-template-with-tutorial'
    )
    await card.hover()
    const tutorialButton = card.getByRole('button', { name: 'See a tutorial' })
    await expect(tutorialButton).toBeVisible()
    const popupPromise = comfyPage.page.waitForEvent('popup', { timeout: 0 })
    await tutorialButton.click()
    const popup = await popupPromise
    expect(popup.url()).toEqual(tutorialUrl)
  })
})

test.describe(
  'Templates deeplink (new user)',
  { tag: ['@slow', '@workflow'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.TutorialCompleted': false },
      initialUrl: '/?template=image_z_image_turbo'
    })

    test.beforeEach(async ({ page }) => {
      await trackElementFlash(page, TestIds.templates.content)
    })

    test('templates dialog never flashes when first-time user opens a template link', async ({
      comfyPage
    }) => {
      await comfyPage.expectNodeCountMinimum(1)

      expect(
        await hasElementFlashed(comfyPage.page, TestIds.templates.content)
      ).toBe(false)
      await expect(comfyPage.templates.content).toBeHidden()
    })
  }
)
