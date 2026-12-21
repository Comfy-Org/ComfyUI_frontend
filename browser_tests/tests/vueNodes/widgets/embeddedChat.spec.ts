import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { EmbeddedChat } from '@e2e/fixtures/components/EmbeddedChat'
import { embeddedChatFixture as test } from '@e2e/fixtures/embeddedChatFixture'

test.describe(
  'Embedded Chat',
  { tag: ['@node', '@widget', '@vue-nodes'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('nodes/embedded_chat')
    })

    test('streams a reply, continues the conversation, and restores it after reload', async ({
      comfyPage,
      chatServer,
    }) => {
      const chat = new EmbeddedChat(comfyPage.page)
      const { conversation, entries, message, send, status } = chat
      const firstPrompt = 'Remember this code: ORCHID-42.'
      const firstReply = 'I will remember your code.'
      const secondPrompt = 'What code did I ask you to remember?'
      const secondReply = 'Your code was ORCHID-42.'
      const transcript = [
        `You ${firstPrompt}`,
        `Assistant ${firstReply}`,
        `You ${secondPrompt}`,
        `Assistant ${secondReply}`,
      ]

      await test.step('Send a message and see a streamed reply before it finishes', async () => {
        await expect(status).toHaveText('One run = one turn')
        await expect(entries).toHaveCount(0)
        await message.fill(firstPrompt)
        await send.click()
        await expect(
          conversation.getByText(firstPrompt, { exact: true }),
        ).toBeVisible()
        chatServer.stream('I will remember')
        await expect(entries).toHaveText(
          [`You ${firstPrompt}`, 'Assistant I will remember'],
          { useInnerText: true },
        )
        await expect(status).toHaveText('Running…')

        chatServer.finish(() => firstReply)
        await expect(entries).toHaveText(transcript.slice(0, 2), {
          useInnerText: true,
        })
        await chat.expectPromptRightAligned(firstPrompt, firstReply)
        await expect(status).toHaveText('One run = one turn')
      })

      await test.step('Send a follow-up and see the answer refer to the first message', async () => {
        await message.fill(secondPrompt)
        await send.click()
        await expect(
          conversation.getByText(secondPrompt, { exact: true }),
        ).toBeVisible()
        chatServer.finish((history) => {
          const previous = history.find((entry) => entry.kind === 'user')
          const code = previous?.text.match(/code: (\S+)\./)?.[1]
          return code ? `Your code was ${code}.` : 'I do not know your code.'
        })
        await expect(entries).toHaveText(transcript, { useInnerText: true })
        await chat.expectPromptRightAligned(secondPrompt, secondReply)
        await expect(status).toHaveText('One run = one turn')
      })

      await test.step('Reload the workflow and see both turns from saved history', async () => {
        await Promise.all([
          comfyPage.page.waitForResponse((response) => {
            const url = new URL(response.url())
            return (
              response.ok() &&
              url.pathname.endsWith('/api/chat/history') &&
              url.searchParams.get('filename') ===
                'chat/snapshot_00002_.safetensors [output]'
            )
          }),
          comfyPage.workflow.reloadAndWaitForApp(),
        ])
        await expect(conversation).toBeVisible()
        await expect(entries).toHaveText(transcript, { useInnerText: true })
        await chat.expectPromptRightAligned(firstPrompt, firstReply)
        await expect(message).toHaveValue('')
      })
    })

    test('keeps the draft retryable when the server never received Send', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      await page.route('**/api/prompt', (route) => route.abort('failed'), {
        times: 1,
      })
      await page.route('**/api/chat/waiting?**', (route) =>
        route.fulfill({ json: [] }),
      )
      await page.route(/\/api\/jobs\/[^/?]+$/, (route) =>
        route.fulfill({ status: 404 }),
      )
      await page.route(/\/api\/jobs\/[^/?]+\/cancel$/, (route) =>
        route.fulfill({ json: { cancelled: false } }),
      )
      const chat = page.getByRole('region', { name: 'Chat', exact: true })
      const message = chat.getByRole('textbox', {
        name: 'Message',
        exact: true,
      })
      const send = chat.getByRole('button', { name: 'Send', exact: true })
      const stop = chat.getByRole('button', { name: 'Stop', exact: true })
      const status = chat.getByRole('status')

      await test.step('Show the uncertain outcome without replaying Send', async () => {
        await message.fill('Keep this draft')
        await send.click()
        await expect(status).toContainText('Could not confirm the run')
        await expect(send).toBeDisabled()
      })

      await test.step('Use Stop to check and recover the draft', async () => {
        await message.hover()
        await stop.hover()
        await stop.click()
        await expect(send).toBeEnabled()
        await expect(message).toHaveValue('Keep this draft')
        await expect(chat.getByRole('log')).toBeEmpty()
        await send.hover()
      })
    })

    test('shows only deduplicated chat labels and selects the highest metadata index', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      await page.route('**/api/chat/files', (route) =>
        route.fulfill({
          json: [
            [
              'z_99999_.safetensors [output]',
              { conversation_name: 'Saved trip', message_index: 2 },
            ],
            [
              'a.safetensors [output]',
              { conversation_name: 'Saved trip', message_index: 10 },
            ],
            ['chat/Not~20a~20chat_100000_.safetensors [output]', {}],
            [
              'model-cache.safetensors',
              { conversation_name: 'Invalid', message_index: -1 },
            ],
          ],
        }),
      )
      await page.route('**/api/chat/history?**', (route) => {
        const filename = new URL(route.request().url()).searchParams.get(
          'filename',
        )
        return route.fulfill({
          json: [
            {
              message_id: 'saved',
              kind: 'assistant',
              text:
                filename === 'a.safetensors [output]'
                  ? 'Latest conversation turn'
                  : 'Earlier turn',
            },
          ],
        })
      })
      const chat = page.getByRole('region', { name: 'Chat', exact: true })
      await chat.getByRole('combobox', { name: 'Saved conversations' }).click()
      const conversation = page.getByRole('option', {
        name: 'Saved trip',
        exact: true,
      })
      await expect(conversation).toHaveCount(1)
      await expect(page.getByRole('option')).toHaveCount(2)
      await conversation.click()
      await expect(chat.getByRole('log')).toContainText(
        'Latest conversation turn',
      )
      await expect(
        chat.getByRole('combobox', { name: 'Saved conversations' }),
      ).toHaveText('Saved trip')
    })

    test('keeps the draft and live reply across workflow tabs', async ({
      comfyPage,
      chatServer,
    }) => {
      const { workflow, page } = comfyPage
      const chatTab = await comfyPage.menu.topbar.getActiveTabName()
      const chat = page.getByRole('region', { name: 'Chat', exact: true })
      const message = chat.getByRole('textbox', {
        name: 'Message',
        exact: true,
      })
      const status = chat.getByRole('status')

      const blankTab =
        await test.step('Leave and return with an unsent draft', async () => {
          await expect(status).toHaveText('One run = one turn')
          await message.fill('What happens while I am away?')
          await workflow.newBlankWorkflow()
          const blankTab = await comfyPage.menu.topbar.getActiveTabName()
          await expect(chat).toHaveCount(0)
          await workflow.switchToTab(chatTab)
          await expect(message).toHaveValue('What happens while I am away?')
          return blankTab
        })

      await test.step('Receive a partial reply while the Chat tab is unmounted', async () => {
        await chat.getByRole('button', { name: 'Send', exact: true }).click()
        await expect(chat.getByRole('log')).toContainText(
          'What happens while I am away?',
        )
        await workflow.switchToTab(blankTab)
        await expect(chat).toHaveCount(0)
        chatServer.stream('I kept working')
        await workflow.switchToTab(chatTab)
        await expect(chat.getByRole('log')).toContainText('I kept working')
        await expect(status).toHaveText('Running…')
        chatServer.finish(() => 'I kept working while you were away.')
        await expect(chat.getByRole('log')).toContainText(
          'I kept working while you were away.',
        )
        await expect(status).toHaveText('One run = one turn')
      })
    })
  },
)
