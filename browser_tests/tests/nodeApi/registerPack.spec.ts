import type { GetExtensionsResponse } from '@comfyorg/ingest-types'
import type { Page } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  FIXTURE_PACK_FOLDER,
  FIXTURE_PACK_ID,
  FIXTURE_PACK_MODULES,
  FIXTURE_PACK_MODULE_SOURCE,
  FIXTURE_PACK_RECORDS
} from '@e2e/fixtures/data/nodeApiFixturePack'
import type { ComfyExtensionContext } from '@/platform/extApi/types'

declare global {
  interface Window {
    __nodeApiFixtureContexts?: {
      readonly module: string
      readonly isInteracting: () => boolean
      readonly ctx: ComfyExtensionContext
    }[]
  }
}

async function serveFixturePack(page: Page, listed: boolean) {
  await page.route('**/extensions', (route) =>
    route.fulfill({
      json: [...FIXTURE_PACK_MODULES] satisfies GetExtensionsResponse
    })
  )
  await page.route('**/extension_packs', (route) =>
    listed
      ? route.fulfill({ json: FIXTURE_PACK_RECORDS })
      : route.fulfill({ status: 404 })
  )
  for (const path of FIXTURE_PACK_MODULES) {
    await page.route(`**${path}*`, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: FIXTURE_PACK_MODULE_SOURCE
      })
    )
  }
}

function packContexts(page: Page) {
  return page.evaluate(() => {
    const seen = window.__nodeApiFixtureContexts ?? []
    return {
      modules: seen.map(({ module }) => module).sort(),
      oneContext: seen.every(({ ctx }) => ctx === seen[0].ctx),
      ids: [...new Set(seen.map(({ ctx }) => ctx.pack.id))],
      aborted: seen.some(({ ctx }) => ctx.signal.aborted)
    }
  })
}

test.describe('A pack folder of two modules that import /comfy/api/v4.js', () => {
  test.describe('with the folder listed by /extension_packs', () => {
    test.beforeEach(({ page }) => serveFixturePack(page, true))

    test('lets the imported module read the idle canvas', async ({
      comfyPage
    }) => {
      await expect
        .poll(() =>
          comfyPage.page.evaluate(() =>
            window.__nodeApiFixtureContexts?.map((entry) =>
              entry.isInteracting()
            )
          )
        )
        .toEqual([false, false])
    })

    test('gives both modules one live context with the listed id', async ({
      comfyPage
    }) => {
      await expect
        .poll(() => packContexts(comfyPage.page))
        .toEqual({
          modules: [...FIXTURE_PACK_MODULES].sort(),
          oneContext: true,
          ids: [FIXTURE_PACK_ID],
          aborted: false
        })
    })
  })

  test.describe('when /extension_packs is missing', () => {
    test.beforeEach(({ page }) => serveFixturePack(page, false))

    test('names the pack after its folder', async ({ comfyPage }) => {
      await expect
        .poll(() => packContexts(comfyPage.page))
        .toEqual({
          modules: [...FIXTURE_PACK_MODULES].sort(),
          oneContext: true,
          ids: [`folder:${FIXTURE_PACK_FOLDER}`],
          aborted: false
        })
    })
  })

  test.describe('served under the base path /ComfyUI/', () => {
    test.use({ initialUrl: '/ComfyUI/' })

    test.beforeEach(async ({ page }) => {
      await page.route('**/ComfyUI/**', (route) => {
        const url = new URL(route.request().url())
        url.pathname = url.pathname.replace(/^\/ComfyUI\//, '/')
        return route.fallback({ url: url.href })
      })
      await serveFixturePack(page, true)
    })

    test('gives both modules one live context with the listed id', async ({
      comfyPage
    }) => {
      await expect
        .poll(() => packContexts(comfyPage.page))
        .toEqual({
          modules: FIXTURE_PACK_MODULES.map((path) => `/ComfyUI${path}`).sort(),
          oneContext: true,
          ids: [FIXTURE_PACK_ID],
          aborted: false
        })
    })
  })
})
