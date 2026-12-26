import { tabChatTransitionsTest } from '@e2e/fixtures/agentTabChatTransitionsFixture'
import { dropAssets } from '@e2e/fixtures/utils/agentAttachmentHelpers'
import type { TwinColor } from '@e2e/fixtures/utils/agentAttachmentTwins'
import {
  holdTwinReads,
  routeTwinUploads,
  stallFirstTwinRead,
  TWIN_NAME,
  TWIN_PROMPT,
  twinImages,
  twinRefs,
  twinRegression,
  writeTwin,
} from '@e2e/fixtures/utils/agentAttachmentTwins'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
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

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26054#discussion_r5058364766
  const adjacentOrders: Array<[TwinColor, TwinColor, TwinColor, TwinColor]> = [
    ['red', 'green', 'red', 'green'],
    ['red', 'green', 'green', 'red'],
    ['green', 'red', 'red', 'green'],
    ['green', 'red', 'green', 'red'],
  ]
  for (const [firstOut, secondOut, firstIn, secondIn] of adjacentOrders) {
    test(
      `adjacent removed images return to their places: remove ${firstOut} then ${secondOut}, reattach ${firstIn} then ${secondIn}`,
      twinRegression,
      async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
        await routeTwinUploads(comfyPage.page, [])
        const names: Record<TwinColor, string> = {
          red: TWIN_NAME,
          green: 'other.png',
          blue: 'third.png',
        }
        const [red, green, blue] = await Promise.all([
          writeTwin(testInfo.outputPath('a'), twinImages.red),
          writeTwin(testInfo.outputPath('b'), twinImages.green, names.green),
          writeTwin(testInfo.outputPath('c'), twinImages.blue, names.blue),
        ])
        const paths: Record<TwinColor, string> = { red, green, blue }
        const order: TwinColor[] = ['red', 'green', 'blue']

        await agentPanel.open()
        await agentPanel.composer.fill(TWIN_PROMPT)
        await agentPanel.fileInput.setInputFiles([red, green, blue])
        await agentPanel.expectAttachmentColors(order)

        const secondOutAt = order
          .filter((color) => color !== firstOut)
          .indexOf(secondOut)
        await agentPanel.removeAttachmentAt(
          order.indexOf(firstOut),
          names[firstOut],
        )
        await agentPanel.removeAttachmentAt(secondOutAt, names[secondOut])
        await agentPanel.expectAttachmentColors(['blue'])

        await agentPanel.fileInput.setInputFiles(paths[firstIn])
        await expect(agentPanel.attachmentChips).toHaveCount(2)
        await agentPanel.fileInput.setInputFiles(paths[secondIn])
        await agentPanel.expectAttachmentColors(order)

        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(sentTurn(postedMessages).attachments).toEqual(
          order.map((color) => twinRefs[color]),
        )
      },
    )
  }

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
        await comfyPage.newTabStart.dismiss()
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
      await comfyPage.newTabStart.dismiss()
      await agentPanel.composer.fill(TWIN_PROMPT)
      await agentPanel.fileInput.setInputFiles(green)
      await agentPanel.expectAttachmentColors(['green'])
      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([twinRefs.green])

      await releaseReads()
      await expect(agentPanel.attachmentChips).toHaveCount(0)
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26054#discussion_r5058364785
      await expect(
        comfyPage.toast.withText(
          enMessages.agent.attachmentDiscardedOnSwitch.replace(
            '{name}',
            TWIN_NAME,
          ),
        ),
      ).toBeVisible()
      await topbar.getTab(0).click()
      await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow')
      await expect(agentPanel.attachmentChips).toHaveCount(1)
      await agentPanel.expectAttachmentColors(['red'])
    },
  )
})

/** How long a twin read may stall before it counts as unreadable. */
const CONTENT_READ_TIMEOUT_MS = 10_000

test.describe(
  'Agent attachment comparison against a read that never finishes',
  { tag: '@cloud' },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26054#discussion_r5058364760
    test(
      'a twin whose comparison read never finishes still attaches and sends',
      twinRegression,
      async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
        test.setTimeout(testInfo.timeout + CONTENT_READ_TIMEOUT_MS * 3)
        await routeTwinUploads(comfyPage.page, [])
        const [red, blue] = await Promise.all([
          writeTwin(testInfo.outputPath('a'), twinImages.red),
          writeTwin(testInfo.outputPath('b'), twinImages.blueSameSize),
        ])

        await agentPanel.open()
        await agentPanel.composer.fill(TWIN_PROMPT)
        await agentPanel.fileInput.setInputFiles(red)
        await agentPanel.expectAttachmentColors(['red'])
        await expect(agentPanel.sendButton).toBeEnabled()

        await stallFirstTwinRead(comfyPage.page)
        await agentPanel.fileInput.setInputFiles(blue)
        await expect(agentPanel.sendButton).toBeDisabled()
        await expect(agentPanel.attachmentChips).toHaveCount(2, {
          timeout: CONTENT_READ_TIMEOUT_MS * 2,
        })
        await expect(agentPanel.sendButton).toBeEnabled({
          timeout: CONTENT_READ_TIMEOUT_MS,
        })
        await agentPanel.expectAttachmentColors(['red', 'blue'])

        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(sentTurn(postedMessages).attachments).toEqual([
          twinRefs.red,
          twinRefs.blue,
        ])
      },
    )
  },
)

test.describe(
  'Agent attachment order across a slow comparison',
  { tag: '@cloud' },
  () => {
    test(
      'an image dropped while picked twins are compared lands after them',
      twinRegression,
      async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
        await routeTwinUploads(comfyPage.page, [])
        const paths = await Promise.all([
          writeTwin(testInfo.outputPath('a'), twinImages.red),
          writeTwin(testInfo.outputPath('b'), twinImages.blueSameSize),
        ])

        await agentPanel.open()
        await agentPanel.composer.fill(TWIN_PROMPT)
        const releaseReads = await holdTwinReads(comfyPage.page)
        await agentPanel.fileInput.setInputFiles(paths)
        await dropAssets(comfyPage.page, agentPanel.root, [
          {
            filename: twinRefs.green,
            kind: 'image',
            width: 4,
            height: 4,
            visible: true,
          },
        ])
        await releaseReads()

        await expect(agentPanel.attachmentChips).toHaveCount(3)
        await expect
          .poll(() =>
            agentPanel.attachmentChips.evaluateAll((chips) =>
              chips.map((chip) => chip.getAttribute('data-attachment-name')),
            ),
          )
          .toEqual([TWIN_NAME, TWIN_NAME, twinRefs.green])
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(sentTurn(postedMessages).attachments).toEqual([
          twinRefs.red,
          twinRefs.blue,
          twinRefs.green,
        ])
      },
    )
  },
)

tabChatTransitionsTest.describe(
  'Agent attachment places across a queued edit',
  { tag: ['@cloud', '@agent'] },
  () => {
    tabChatTransitionsTest(
      'editing a queued prompt does not move a removed image in the draft',
      twinRegression,
      async ({ tabChats, page }, testInfo) => {
        const { panel } = tabChats
        await routeTwinUploads(page, [])
        const [red, green, blue] = await Promise.all([
          writeTwin(testInfo.outputPath('a'), twinImages.red),
          writeTwin(testInfo.outputPath('b'), twinImages.green, 'other.png'),
          writeTwin(testInfo.outputPath('c'), twinImages.blue, 'third.png'),
        ])
        const queue = panel.root.getByTestId('agent-prompt-queue')

        await tabChatTransitionsTest.step(
          'queue a prompt with red then green',
          async () => {
            await panel.sendMessage('Build a portrait workflow')
            await expect(tabChats.working(0)).toBeVisible()
            await panel.composer.fill(TWIN_PROMPT)
            await panel.fileInput.setInputFiles([red, green])
            await panel.expectAttachmentColors(['red', 'green'])
            await panel.sendButton.click()
            await expect(queue).toContainText(
              enMessages.agent.queue.queued.replace('{count}', '1'),
            )
          },
        )

        await tabChatTransitionsTest.step(
          'the draft remembers red before blue',
          async () => {
            await panel.fileInput.setInputFiles([red, blue])
            await panel.expectAttachmentColors(['red', 'blue'])
            await panel.removeAttachmentAt(0, TWIN_NAME)
            await panel.expectAttachmentColors(['blue'])
          },
        )

        await tabChatTransitionsTest.step(
          'remove red from the queued prompt, then cancel',
          async () => {
            await queue
              .getByRole('button', { name: enMessages.agent.queue.edit })
              .click()
            await panel.expectAttachmentColors(['red', 'green'])
            await panel.removeAttachmentAt(0, TWIN_NAME)
            await panel.expectAttachmentColors(['green'])
            await panel.root
              .getByRole('button', {
                name: enMessages.agent.queue.cancelEdit,
                exact: true,
              })
              .click()
            await panel.expectAttachmentColors(['blue'])
          },
        )

        await tabChatTransitionsTest.step(
          'red returns to its place in the draft',
          async () => {
            await panel.fileInput.setInputFiles(red)
            await panel.expectAttachmentColors(['red', 'blue'])
          },
        )
      },
    )

    tabChatTransitionsTest(
      'editing a prompt queued without a removed image puts it back in its place',
      twinRegression,
      async ({ tabChats, page }, testInfo) => {
        const { panel } = tabChats
        await routeTwinUploads(page, [])
        const [red, green] = await Promise.all([
          writeTwin(testInfo.outputPath('a'), twinImages.red),
          writeTwin(testInfo.outputPath('b'), twinImages.green, 'other.png'),
        ])
        const queue = panel.root.getByTestId('agent-prompt-queue')

        await panel.sendMessage('Build a portrait workflow')
        await expect(tabChats.working(0)).toBeVisible()
        await panel.composer.fill(TWIN_PROMPT)
        await panel.fileInput.setInputFiles([red, green])
        await panel.expectAttachmentColors(['red', 'green'])
        await panel.removeAttachmentAt(0, TWIN_NAME)
        await panel.expectAttachmentColors(['green'])
        await panel.sendButton.click()
        await expect(queue).toContainText(
          enMessages.agent.queue.queued.replace('{count}', '1'),
        )
        await expect(panel.attachmentChips).toHaveCount(0)

        await queue
          .getByRole('button', { name: enMessages.agent.queue.edit })
          .click()
        await panel.expectAttachmentColors(['green'])
        await panel.fileInput.setInputFiles(red)
        await panel.expectAttachmentColors(['red', 'green'])
      },
    )
  },
)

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

/** The per-message attachment limit (`MAX_TURN_ATTACHMENTS`). */
const MAX_TURN_ATTACHMENTS = 25

test.describe(
  'Agent attachment comparison at capacity',
  { tag: '@cloud' },
  () => {
    test(
      'comparing a pick against a full tray does not hold the send',
      twinRegression,
      async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
        const page = comfyPage.page
        await routeTwinUploads(page, [])
        await page.route('**/api/upload/image', (route) => {
          const body =
            route.request().postDataBuffer()?.toString('latin1') ?? ''
          const filler = /filename="(filler-\d+)\.png"/.exec(body)?.[1]
          if (!filler) return route.fallback()
          return route.fulfill(
            jsonRoute({ name: `${filler}.png`, subfolder: '', type: 'input' }),
          )
        })
        const red = await writeTwin(testInfo.outputPath('a'), twinImages.red)
        const fillers = await Promise.all(
          Array.from({ length: MAX_TURN_ATTACHMENTS - 1 }, (_unused, index) =>
            writeTwin(
              testInfo.outputPath(`filler-${index}`),
              twinImages.green,
              `filler-${index}.png`,
            ),
          ),
        )
        const redAgain = await writeTwin(
          testInfo.outputPath('again'),
          twinImages.red,
        )

        await agentPanel.open()
        await agentPanel.composer.fill(TWIN_PROMPT)
        await agentPanel.fileInput.setInputFiles([red, ...fillers])
        await expect(agentPanel.attachmentChips).toHaveCount(
          MAX_TURN_ATTACHMENTS,
        )
        await expect(agentPanel.sendButton).toBeEnabled()

        const releaseReads = await holdTwinReads(page)
        await agentPanel.fileInput.setInputFiles(redAgain)
        await expect(agentPanel.sendButton).toBeEnabled()
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(sentTurn(postedMessages).attachments).toHaveLength(
          MAX_TURN_ATTACHMENTS,
        )

        await releaseReads()
        await expect(agentPanel.attachmentChips).toHaveCount(0)

        // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26054#discussion_r5058505225
        await expect(
          comfyPage.toast.withText(
            enMessages.agent.attachmentsAlreadyAdded
              .split(' | ')[0]
              .replace('{name}', TWIN_NAME),
          ),
        ).toBeVisible()
        await expect(
          comfyPage.toast.withText(
            enMessages.agent.attachmentCountExceeded.replace(
              '{count}',
              String(MAX_TURN_ATTACHMENTS),
            ),
          ),
        ).toHaveCount(0)
        expect(postedMessages).toHaveLength(1)
      },
    )
  },
)
