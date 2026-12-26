import type { TwinColor } from '@e2e/fixtures/utils/agentAttachmentTwins'
import {
  holdTwinReads,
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

  test(
    'a different twin still attaches after the panel is reopened',
    twinRegression,
    async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
      await routeTwinUploads(comfyPage.page, [])
      const [red, blue] = await Promise.all([
        writeTwin(testInfo.outputPath('a'), twinImages.red),
        writeTwin(testInfo.outputPath('b'), twinImages.blueSameSize),
      ])

      await agentPanel.open()
      await agentPanel.composer.fill(TWIN_PROMPT)
      await agentPanel.fileInput.setInputFiles(red)
      await agentPanel.expectAttachmentColors(['red'])

      await agentPanel.openFromClosed()
      await agentPanel.fileInput.setInputFiles(blue)
      await expect(agentPanel.attachmentChips).toHaveCount(2)
      await agentPanel.expectAttachmentColors(['red', 'blue'])

      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([
        twinRefs.red,
        twinRefs.blue,
      ])
    },
  )

  test(
    'a picked image does not take a place another chat remembers',
    twinRegression,
    async ({ agentPanel, comfyPage }, testInfo) => {
      const { topbar } = comfyPage.menu
      await routeTwinUploads(comfyPage.page, [])
      const [red, blue, green] = await Promise.all([
        writeTwin(testInfo.outputPath('a'), twinImages.red),
        writeTwin(testInfo.outputPath('b'), twinImages.blueSameSize),
        writeTwin(testInfo.outputPath('c'), twinImages.green, 'other.png'),
      ])

      await agentPanel.open()

      await test.step('the first chat remembers where red was', async () => {
        await agentPanel.fileInput.setInputFiles(red)
        await agentPanel.fileInput.setInputFiles(green)
        await agentPanel.expectAttachmentColors(['red', 'green'])
        await agentPanel.removeAttachmentAt(0, TWIN_NAME)
      })

      await test.step('the second chat remembers where blue was', async () => {
        await topbar.newWorkflowButton.click()
        await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow (2)')
        await expect(agentPanel.attachmentChips).toHaveCount(0)
        await agentPanel.fileInput.setInputFiles(blue)
        await agentPanel.fileInput.setInputFiles(green)
        await agentPanel.expectAttachmentColors(['blue', 'green'])
        await agentPanel.removeAttachmentAt(0, TWIN_NAME)
      })

      await test.step('red is new to the second chat, so it goes last', async () => {
        await agentPanel.fileInput.setInputFiles(red)
        await agentPanel.expectAttachmentColors(['green', 'red'])
      })

      await test.step('red returns to its place in the first chat', async () => {
        await topbar.getTab(0).click()
        await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow')
        await agentPanel.expectAttachmentColors(['green'])
        await agentPanel.fileInput.setInputFiles(red)
        await agentPanel.expectAttachmentColors(['red', 'green'])
      })
    },
  )

  test(
    'a slow comparison in one chat does not hold a pick in another',
    twinRegression,
    async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
      const { topbar } = comfyPage.menu
      await routeTwinUploads(comfyPage.page, [])
      const [red, blue, green] = await Promise.all([
        writeTwin(testInfo.outputPath('a'), twinImages.red),
        writeTwin(testInfo.outputPath('b'), twinImages.blueSameSize),
        writeTwin(testInfo.outputPath('c'), twinImages.green, 'other.png'),
      ])

      await agentPanel.open()
      await agentPanel.fileInput.setInputFiles(red)
      await agentPanel.expectAttachmentColors(['red'])
      const releaseReads = await holdTwinReads(comfyPage.page)
      await agentPanel.fileInput.setInputFiles(blue)

      await topbar.newWorkflowButton.click()
      await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow (2)')
      await agentPanel.composer.fill(TWIN_PROMPT)
      await agentPanel.fileInput.setInputFiles(green)
      await agentPanel.expectAttachmentColors(['green'])
      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([twinRefs.green])

      await releaseReads()
      await topbar.getTab(0).click()
      await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow')
      await agentPanel.expectAttachmentColors(['red'])
    },
  )
})

test.describe(
  'Agent attachment identity across a withdrawn send',
  { tag: '@cloud' },
  () => {
    test.use({
      agentConsentAccepted: false,
      initialLocalStorage: {
        'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
          'true',
        'Comfy.AgentPanel.onboarded.test-user-e2e.ws-personal': 'true',
      },
    })

    test(
      'a removed image returns to its place after a held send is withdrawn',
      twinRegression,
      async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
        await routeTwinUploads(comfyPage.page, [])
        const [red, green] = await Promise.all([
          writeTwin(testInfo.outputPath('a'), twinImages.red),
          writeTwin(testInfo.outputPath('c'), twinImages.green, 'other.png'),
        ])
        const consent = comfyPage.page.getByRole('dialog', {
          name: enMessages.agent.consent.title,
        })

        await agentPanel.composer.fill(TWIN_PROMPT)
        await agentPanel.fileInput.setInputFiles([red, green])
        await agentPanel.expectAttachmentColors(['red', 'green'])
        await agentPanel.removeAttachmentAt(0, TWIN_NAME)

        await agentPanel.sendButton.click()
        await expect(consent).toBeVisible()
        await comfyPage.page.keyboard.press('Escape')
        await expect(consent).toHaveCount(0)
        await agentPanel.expectAttachmentColors(['green'])

        await agentPanel.fileInput.setInputFiles(red)
        await agentPanel.expectAttachmentColors(['red', 'green'])
        expect(postedMessages).toHaveLength(0)
      },
    )
  },
)
