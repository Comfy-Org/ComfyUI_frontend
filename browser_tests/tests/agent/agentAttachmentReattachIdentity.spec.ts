import type { TwinColor } from '@e2e/fixtures/utils/agentAttachmentTwins'
import {
  routeTwinUploads,
  TWIN_NAME,
  TWIN_PROMPT,
  twinImages,
  twinRefs,
  twinRegression,
  writeTwin,
} from '@e2e/fixtures/utils/agentAttachmentTwins'
import { agentTest as test, sentTurn } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe('Agent attachment identity', { tag: '@cloud' }, () => {
  test(
    'reattaching a removed image puts it back in its place',
    twinRegression,
    async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
      await routeTwinUploads(comfyPage.page, [])
      const [red, blue] = await Promise.all([
        writeTwin(testInfo.outputPath('a'), twinImages.red),
        writeTwin(testInfo.outputPath('b'), twinImages.blue),
      ])

      await agentPanel.open()
      await agentPanel.composer.fill(TWIN_PROMPT)
      await agentPanel.fileInput.setInputFiles([red, blue])
      await agentPanel.expectAttachmentColors(['red', 'blue'])

      await agentPanel.removeAttachmentAt(0, TWIN_NAME)
      await agentPanel.fileInput.setInputFiles(red)
      await expect(agentPanel.attachmentChips).toHaveCount(2)
      await agentPanel.expectAttachmentColors(['red', 'blue'])

      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([
        twinRefs.red,
        twinRefs.blue,
      ])
      await agentPanel.expectReplyImageColors(['red', 'blue'])
    },
  )

  test(
    'two different images with the same name, size and time both attach',
    twinRegression,
    async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
      const uploads: TwinColor[] = []
      await routeTwinUploads(comfyPage.page, uploads)
      expect(twinImages.blueSameSize).toHaveLength(twinImages.red.length)
      const paths = await Promise.all([
        writeTwin(testInfo.outputPath('a'), twinImages.red),
        writeTwin(testInfo.outputPath('b'), twinImages.blueSameSize),
      ])

      await agentPanel.open()
      await agentPanel.composer.fill(TWIN_PROMPT)
      await agentPanel.fileInput.setInputFiles(paths)
      await expect(agentPanel.attachmentChips).toHaveCount(2)
      await agentPanel.expectAttachmentColors(['red', 'blue'])
      expect(uploads).toHaveLength(2)
      expect(uploads).toEqual(expect.arrayContaining(['red', 'blue']))

      await test.step('the same file again is still a duplicate', async () => {
        await agentPanel.fileInput.setInputFiles(paths[0])
        await expect(
          comfyPage.toast.withText(
            enMessages.agent.attachmentsAlreadyAdded
              .split(' | ')[0]
              .replace('{name}', TWIN_NAME),
          ),
        ).toBeVisible()
        await expect(agentPanel.attachmentChips).toHaveCount(2)
      })

      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([
        twinRefs.red,
        twinRefs.blue,
      ])
    },
  )

  test(
    'a reattached twin returns to its place after the other twin is removed',
    twinRegression,
    async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
      await routeTwinUploads(comfyPage.page, [])
      const [red, blue, green] = await Promise.all([
        writeTwin(testInfo.outputPath('a'), twinImages.red),
        writeTwin(testInfo.outputPath('b'), twinImages.blueSameSize),
        writeTwin(testInfo.outputPath('c'), twinImages.green, 'other.png'),
      ])

      await agentPanel.open()
      await agentPanel.composer.fill(TWIN_PROMPT)
      await agentPanel.fileInput.setInputFiles([red, blue])
      await agentPanel.expectAttachmentColors(['red', 'blue'])
      await agentPanel.fileInput.setInputFiles(green)
      await agentPanel.expectAttachmentColors(['red', 'blue', 'green'])

      await agentPanel.removeAttachmentAt(0, TWIN_NAME)
      await agentPanel.removeAttachmentAt(0, TWIN_NAME)
      await agentPanel.fileInput.setInputFiles(blue)
      await agentPanel.expectAttachmentColors(['blue', 'green'])

      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([
        twinRefs.blue,
        twinRefs.green,
      ])
    },
  )
})
