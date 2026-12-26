import { truncate, unlink, writeFile } from 'node:fs/promises'

import type {
  UploadImageErrors,
  UploadImageResponse,
} from '@comfyorg/ingest-types'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'
import type { Route } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe('Agent attachment cancellation', { tag: '@cloud' }, () => {
  test(
    'starting a new chat releases upload capacity for the next draft',
    {
      annotation: {
        type: 'regression',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/21588#discussion_r4378869451',
      },
    },
    async ({ comfyPage, agentPanel }) => {
      const page = comfyPage.page
      let releaseUploads = () => {}
      const uploadsHeld = new Promise<void>((resolve) => {
        releaseUploads = resolve
      })
      const uploadsSettled = new Set<Promise<void>>()
      let uploadCount = 0
      function holdUpload(route: Route) {
        uploadCount += 1
        const uploadSettled = uploadsHeld.then(() => route.abort())
        uploadsSettled.add(uploadSettled)
        return uploadSettled
      }
      await page.route('**/api/upload/image', holdUpload)

      try {
        await agentPanel.open()
        await agentPanel.fileInput.setInputFiles(
          Array.from({ length: 3 }, (_, index) => ({
            name: `old-draft-${index}.png`,
            mimeType: 'image/png',
            buffer: Buffer.from(`old draft ${index}`),
          })),
        )
        await expect.poll(() => uploadCount).toBe(3)
        await expect(agentPanel.attachmentChips).toHaveCount(3)

        await agentPanel.root
          .getByRole('button', {
            name: enMessages.agent.newChat,
            exact: true,
          })
          .click()
        await expect(agentPanel.attachmentChips).toHaveCount(0)
        await agentPanel.fileInput.setInputFiles({
          name: 'new-draft.png',
          mimeType: 'image/png',
          buffer: Buffer.from('new draft'),
        })

        await expect(agentPanel.attachmentChip('new-draft.png')).toBeVisible()
        await expect.poll(() => uploadCount).toBe(4)
      } finally {
        releaseUploads()
        await Promise.all(uploadsSettled)
        await page.unroute('**/api/upload/image', holdUpload)
      }
    },
  )

  test('closing the panel removes a pending upload and preserves a sendable draft', async ({
    comfyPage,
    agentPanel,
  }) => {
    const page = comfyPage.page
    let releaseUpload = () => {}
    const uploadHeld = new Promise<void>((resolve) => {
      releaseUpload = resolve
    })
    let uploadSettled = Promise.resolve()
    const holdUpload = (route: Route) => {
      uploadSettled = uploadHeld.then(() => route.abort())
      return uploadSettled
    }
    await page.route('**/api/upload/image', holdUpload)

    try {
      const openButton = page.getByRole('button', {
        name: enMessages.agent.entryButton,
        exact: true,
      })
      await agentPanel.open()
      const panel = page.locator('#agent-panel-root')
      const composer = agentPanel.composer
      const send = panel.getByRole('button', { name: 'Send', exact: true })
      await composer.fill('Keep this draft')
      await expect(send).toBeEnabled()

      const uploadReceived = page.waitForRequest('**/api/upload/image')
      await panel
        .getByTestId('agent-file-input')
        .setInputFiles(assetPath('plain_video.mp4'))
      await uploadReceived
      await expect(
        panel
          .getByTestId('composer-asset-section')
          .getByRole('group', { name: 'plain_video.mp4' }),
      ).toBeVisible()
      await expect(send).toBeDisabled()

      await panel
        .getByRole('button', { name: enMessages.g.close, exact: true })
        .click()
      await expect(panel).toHaveCount(0)
      await openButton.click()

      await expect(composer).toHaveText('Keep this draft')
      await expect(
        panel.getByRole('group', { name: 'plain_video.mp4' }),
      ).toHaveCount(0)
      await expect(send).toBeEnabled()
    } finally {
      releaseUpload()
      await uploadSettled
      await page.unroute('**/api/upload/image', holdUpload)
    }
  })
})

const sessionCookieRefusal: UploadImageErrors[401] = {
  code: 'UNAUTHORIZED',
  message: 'invalid session cookie',
}

test.describe('Agent attachment validation', { tag: ['@cloud', '@ui'] }, () => {
  test(
    'an unreadable attachment explains how to retry and preserves the draft',
    {
      annotation: {
        type: 'regression',
        description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25666',
      },
    },
    async ({ comfyPage, agentPanel }, testInfo) => {
      const fileName = 'picked.png'
      const path = testInfo.outputPath(fileName)
      const draft = 'Keep this draft'
      await writeFile(path, 'image bytes')
      await agentPanel.open()
      await agentPanel.composer.fill(draft)

      const readFailures = await comfyPage.page.evaluateHandle(() => {
        const errors: string[] = []
        window.addEventListener('unhandledrejection', (event) => {
          if (event.reason instanceof DOMException)
            errors.push(event.reason.name)
        })
        return errors
      })

      await agentPanel.fileInput.evaluate((input) => {
        input.addEventListener(
          'change',
          (event) => event.stopImmediatePropagation(),
          {
            capture: true,
            once: true,
          },
        )
      })
      await agentPanel.fileInput.setInputFiles(path)
      await truncate(path, 1)
      await agentPanel.fileInput.dispatchEvent('change')

      await expect(
        comfyPage.toast.withText(
          enMessages.agent.attachmentUnreadable.replace('{name}', fileName),
        ),
      ).toBeVisible()
      await expect(agentPanel.attachmentChip(fileName)).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText(draft)
      await expect(agentPanel.sendButton).toBeEnabled()
      expect(await readFailures.jsonValue()).not.toContain('NotReadableError')
    },
  )

  test(
    'an attachment deleted after it was picked explains how to retry',
    {
      annotation: {
        type: 'regression',
        description: 'https://comfy-org.sentry.io/issues/7907896481/',
      },
    },
    async ({ comfyPage, agentPanel }, testInfo) => {
      const fileName = 'vanished.png'
      const path = testInfo.outputPath(fileName)
      const draft = 'Keep this draft'
      await writeFile(path, 'image bytes')
      await agentPanel.open()
      await agentPanel.composer.fill(draft)

      await agentPanel.fileInput.evaluate((input) => {
        input.addEventListener(
          'change',
          (event) => event.stopImmediatePropagation(),
          {
            capture: true,
            once: true,
          },
        )
      })
      await agentPanel.fileInput.setInputFiles(path)
      const pickedSize = await agentPanel.fileInput.evaluate(
        (input: HTMLInputElement) => input.files?.[0]?.size,
      )
      expect(pickedSize).toBeGreaterThan(0)
      await unlink(path)
      await agentPanel.fileInput.dispatchEvent('change')

      await expect(
        comfyPage.toast.withText(
          enMessages.agent.attachmentUnreadable.replace('{name}', fileName),
        ),
      ).toBeVisible()
      await expect(agentPanel.attachmentChip(fileName)).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText(draft)
      await expect(agentPanel.sendButton).toBeEnabled()

      const replacement = 'test_upload_image.png'
      await comfyPage.page.route(
        '**/api/upload/image',
        (route) =>
          route.fulfill({
            json: { name: replacement, subfolder: '', type: 'input' },
          }),
        { times: 1 },
      )
      const uploaded = comfyPage.page.waitForResponse('**/api/upload/image')
      await agentPanel.fileInput.setInputFiles(assetPath(replacement))
      expect((await uploaded).ok()).toBe(true)
      await expect(agentPanel.attachmentChip(replacement)).toBeVisible()
      await expect(agentPanel.composer).toHaveText(draft)
      await expect(agentPanel.sendButton).toBeEnabled()
    },
  )

  test(
    'a failed upload shows a filename warning and preserves the draft',
    {
      annotation: {
        type: 'regression',
        description: 'https://linear.app/comfyorg/issue/FRONT-2515',
      },
    },
    async ({ comfyPage, agentPanel }) => {
      const fileName = 'failed-upload.png'
      const draft = 'Keep this draft'
      const serverDetail = 'Internal storage detail'
      await comfyPage.page.route(
        '**/api/upload/image',
        (route) => route.fulfill({ status: 500, body: serverDetail }),
        { times: 1 },
      )

      await agentPanel.open()
      await agentPanel.composer.fill(draft)
      await agentPanel.fileInput.setInputFiles({
        name: fileName,
        mimeType: 'image/png',
        buffer: Buffer.from('image bytes'),
      })

      await expect(
        comfyPage.toast.withText(
          enMessages.agent.attachmentUploadFailed.replace('{name}', fileName),
        ),
      ).toBeVisible()
      await expect(comfyPage.toast.withText(serverDetail)).toHaveCount(0)
      await expect(agentPanel.attachmentChip(fileName)).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText(draft)
      await expect(agentPanel.sendButton).toBeEnabled()
    },
  )

  test('an upload refused with 401 asks the user to sign in again and preserves the draft', async ({
    comfyPage,
    agentPanel,
  }) => {
    const fileName = 'session-ended.png'
    const draft = 'Keep this draft'
    await comfyPage.page.route(
      '**/api/upload/image',
      (route) =>
        route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify(sessionCookieRefusal),
        }),
      { times: 1 },
    )

    await agentPanel.open()
    await agentPanel.composer.fill(draft)
    await agentPanel.fileInput.setInputFiles({
      name: fileName,
      mimeType: 'image/png',
      buffer: Buffer.from('image bytes'),
    })

    await expect(
      comfyPage.toast.withText(
        enMessages.agent.attachmentSessionEnded.replace('{name}', fileName),
      ),
    ).toBeVisible()
    await expect(agentPanel.attachmentChip(fileName)).toHaveCount(0)
    await expect(agentPanel.composer).toHaveText(draft)
  })

  test(
    'a 401 on one of two uploads keeps the sibling, and one retry after signing in again attaches the file',
    {
      annotation: {
        type: 'regression',
        description: 'https://comfy-org.sentry.io/issues/7919797920/',
      },
    },
    async ({ comfyPage, agentPanel }) => {
      const page = comfyPage.page
      const expired = 'session-ended.png'
      const sibling = 'still-signed-in.png'
      const draft = 'Keep this draft'
      const uploads: string[] = []
      async function answerUpload(route: Route) {
        const request = route.request()
        const body = request.postDataBuffer()?.toString('latin1') ?? ''
        const name =
          [expired, sibling].find((candidate) =>
            body.includes(`filename="${candidate}"`),
          ) ?? 'unknown'
        uploads.push(name)
        const cookie = (await request.headerValue('cookie')) ?? ''
        if (name === expired && !cookie.includes('session=renewed'))
          return route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify(sessionCookieRefusal),
          })
        const response: UploadImageResponse = {
          name,
          subfolder: '',
          type: 'input',
        }
        return route.fulfill(jsonRoute(response))
      }
      await page.route('**/api/upload/image', answerUpload)

      try {
        await agentPanel.open()
        await agentPanel.composer.fill(draft)
        await agentPanel.fileInput.setInputFiles(
          [expired, sibling].map((name) => ({
            name,
            mimeType: 'image/png',
            buffer: Buffer.from(name),
          })),
        )

        await expect(
          comfyPage.toast.withText(
            enMessages.agent.attachmentSessionEnded.replace('{name}', expired),
          ),
        ).toBeVisible()
        await expect(agentPanel.attachmentChip(expired)).toHaveCount(0)
        // The refused response can win the race: its toast may show while the
        // sibling's request has not reached the route yet. Wait for both.
        await expect.poll(() => uploads.length).toBe(2)
        expect(uploads).toEqual(expect.arrayContaining([expired, sibling]))
        await expect(agentPanel.attachmentChip(sibling)).toBeVisible()
        await expect(
          agentPanel
            .attachmentChip(sibling)
            .getByRole('status', { name: enMessages.agent.uploading }),
        ).toHaveCount(0)
        await expect(agentPanel.composer).toHaveText(draft)

        await page.context().addCookies([
          {
            name: 'session',
            value: 'renewed',
            url: new URL(page.url()).origin,
          },
        ])
        await agentPanel.fileInput.setInputFiles({
          name: expired,
          mimeType: 'image/png',
          buffer: Buffer.from(expired),
        })

        await expect(agentPanel.attachmentChip(expired)).toBeVisible()
        await expect(agentPanel.attachmentChip(sibling)).toBeVisible()
        await expect(agentPanel.attachmentChips).toHaveCount(2)
        await expect(agentPanel.composer).toHaveText(draft)
        await expect(agentPanel.sendButton).toBeEnabled()
        await expect
          .poll(() => uploads.filter((name) => name === expired).length)
          .toBe(2)
        expect(uploads.filter((name) => name === sibling)).toHaveLength(1)
        expect(uploads.at(-1)).toBe(expired)
      } finally {
        await page.unroute('**/api/upload/image', answerUpload)
      }
    },
  )

  test('retains an invalid video across reopening and blocks Send until removal', async ({
    comfyPage,
    agentPanel,
  }) => {
    await agentPanel.open()
    await agentPanel.composer.fill('Describe this video')
    await expect(agentPanel.sendButton).toBeEnabled()
    await agentPanel.fileInput.setInputFiles({
      name: 'renamed.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('plain text'),
    })

    await expect(
      agentPanel.attachmentChip('renamed.mp4').getByRole('status', {
        name: enMessages.agent.attachmentInvalidVideo.replace(
          '{name}',
          'renamed.mp4',
        ),
      }),
    ).toBeVisible()
    await expect(agentPanel.sendButton).toBeDisabled()
    await agentPanel.sendButton.hover()
    await expect(
      new Tooltip(comfyPage.page).named(
        enMessages.agent.sendBlockedByInvalidVideo.replace(
          '{name}',
          'renamed.mp4',
        ),
      ),
    ).toBeVisible()
    await agentPanel.composer.press('Enter')
    await expect(agentPanel.composer).toHaveText('Describe this video')
    await agentPanel.close()
    await agentPanel.open()
    await agentPanel.attachmentChip('renamed.mp4').getByRole('status').hover()
    await expect(
      new Tooltip(comfyPage.page).named(
        enMessages.agent.attachmentInvalidVideo.replace(
          '{name}',
          'renamed.mp4',
        ),
      ),
    ).toBeVisible()
    await expect(agentPanel.sendButton).toBeDisabled()
    await expect(
      comfyPage.toast.withText(
        enMessages.agent.attachmentInvalidVideo.replace(
          '{name}',
          'renamed.mp4',
        ),
      ),
    ).toHaveCount(0)
    await agentPanel.composer.press('End')
    await agentPanel.composer.pressSequentially(' @')
    await expect(
      agentPanel.root.getByRole('menuitem', {
        name: enMessages.agent.nodes,
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      agentPanel.root.getByRole('menuitem', { name: 'renamed.mp4' }),
    ).toHaveCount(0)
    await agentPanel.composer.press('Escape')
    const removeButton = agentPanel
      .attachmentChip('renamed.mp4')
      .getByRole('button', {
        name: enMessages.agent.removeAsset.replace('{name}', 'renamed.mp4'),
      })
    await comfyPage.page.mouse.move(-1, -1)
    await expect(removeButton).toHaveCSS('opacity', '0')
    await agentPanel.attachmentChip('renamed.mp4').hover()
    await expect(removeButton).toHaveCSS('opacity', '1')
    await removeButton.click()
    await expect(agentPanel.attachmentChip('renamed.mp4')).toHaveCount(0)
    await expect(agentPanel.sendButton).toBeEnabled()
  })

  test('shows an inline error for text renamed as video from drag and drop', async ({
    comfyPage,
    agentPanel,
  }) => {
    const page = comfyPage.page
    await agentPanel.open()
    const dataTransfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer()
      transfer.items.add(
        new File(['plain text'], 'renamed.mp4', { type: 'video/mp4' }),
      )
      return transfer
    })
    try {
      await agentPanel.root.dispatchEvent('drop', { dataTransfer })
    } finally {
      await dataTransfer.dispose()
    }

    await expect(
      agentPanel.attachmentChip('renamed.mp4').getByRole('status', {
        name: enMessages.agent.attachmentInvalidVideo.replace(
          '{name}',
          'renamed.mp4',
        ),
      }),
    ).toBeVisible()
    await agentPanel.attachmentChip('renamed.mp4').getByRole('status').hover()
    await expect(
      new Tooltip(comfyPage.page).named(
        enMessages.agent.attachmentInvalidVideo.replace(
          '{name}',
          'renamed.mp4',
        ),
      ),
    ).toBeVisible()
  })
})
