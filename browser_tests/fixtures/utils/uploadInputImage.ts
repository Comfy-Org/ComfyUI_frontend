import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

/** Uploads a PNG to the backend's input folder, replacing any file with the same name. */
export async function uploadInputImage(
  comfyPage: ComfyPage,
  name: string,
  buffer: Buffer,
) {
  const response = await comfyPage.page.request.post(
    `${comfyPage.url}/api/upload/image`,
    {
      multipart: {
        image: { name, mimeType: 'image/png', buffer },
        overwrite: 'true',
        type: 'input',
      },
    },
  )
  expect(response.ok()).toBe(true)
}
