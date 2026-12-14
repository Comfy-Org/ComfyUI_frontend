import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import type { Page } from '@playwright/test'

export async function routeDevToolsExtension(
  page: Page,
  fileName: string
): Promise<void> {
  await page.route('**/scripts/app.js', (route) =>
    route.fulfill({
      body: "export const app = window.comfyAPI?.app?.app ?? (await import('/src/scripts/appRegistry.ts')).useApp()",
      contentType: 'text/javascript'
    })
  )
  await page.route(
    `**/extensions/ComfyUI_devtools/${fileName}*`,
    async (route) =>
      route.fulfill({
        body: await readFile(
          resolve(import.meta.dirname, '../../../tools/devtools/web', fileName),
          'utf8'
        ),
        contentType: 'text/javascript'
      })
  )
  await page.route('**/api/extensions', (route) =>
    route.fulfill({
      json: [`/extensions/ComfyUI_devtools/${fileName}`]
    })
  )
}
