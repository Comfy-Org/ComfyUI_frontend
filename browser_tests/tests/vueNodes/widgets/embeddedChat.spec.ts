import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { conversationFilename } from '@e2e/fixtures/data/embeddedChat'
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
      chatServer
    }) => {
      const chat = comfyPage.page.getByRole('region', {
        name: 'Chat',
        exact: true
      })
      const conversation = chat.getByRole('log', { name: 'Conversation' })
      const entries = conversation.getByRole('article')
      const message = chat.getByRole('textbox', {
        name: 'Message',
        exact: true
      })
      const send = chat.getByRole('button', { name: 'Send', exact: true })
      const status = chat.getByRole('status')
      const firstPrompt = 'Remember this code: ORCHID-42.'
      const firstReply = 'I will remember your code.'
      const secondPrompt = 'What code did I ask you to remember?'
      const secondReply = 'Your code was ORCHID-42.'
      const transcript = [
        `You ${firstPrompt}`,
        `Assistant ${firstReply}`,
        `You ${secondPrompt}`,
        `Assistant ${secondReply}`
      ]

      await test.step('Send a message and see a streamed reply before it finishes', async () => {
        await expect(status).toHaveText('One run = one turn')
        await expect(entries).toHaveCount(0)
        await message.fill(firstPrompt)
        await send.click()
        await expect(
          conversation.getByText(firstPrompt, { exact: true })
        ).toBeVisible()
        chatServer.stream('I will remember')
        await expect(entries).toHaveText(
          [`You ${firstPrompt}`, 'Assistant I will remember'],
          { useInnerText: true }
        )
        await expect(status).toHaveText('Running…')

        chatServer.finish(() => firstReply)
        await expect(entries).toHaveText(transcript.slice(0, 2), {
          useInnerText: true
        })
        await expect(status).toHaveText('One run = one turn')
      })

      await test.step('Send a follow-up and see the answer refer to the first message', async () => {
        await message.fill(secondPrompt)
        await send.click()
        await expect(
          conversation.getByText(secondPrompt, { exact: true })
        ).toBeVisible()
        chatServer.finish((history) => {
          const previous = history.find((entry) => entry.kind === 'user')
          const code = previous?.text.match(/code: (\S+)\./)?.[1]
          return code ? `Your code was ${code}.` : 'I do not know your code.'
        })
        await expect(entries).toHaveText(transcript, { useInnerText: true })
        await expect(status).toHaveText('One run = one turn')
      })

      await test.step('Reload the workflow and see both turns from saved history', async () => {
        await Promise.all([
          comfyPage.page.waitForResponse((response) => {
            const url = new URL(response.url())
            return (
              response.ok() &&
              url.pathname.endsWith('/api/chat/history') &&
              url.searchParams.get('filename') === conversationFilename
            )
          }),
          comfyPage.workflow.reloadAndWaitForApp()
        ])
        await expect(conversation).toBeVisible()
        await expect(entries).toHaveText(transcript, { useInnerText: true })
        await expect(message).toHaveValue('')
      })
    })
  }
)
