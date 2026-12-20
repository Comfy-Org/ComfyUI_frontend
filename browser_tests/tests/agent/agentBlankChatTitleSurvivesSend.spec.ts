import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

const TYPED_TITLE = 'Foggy cabin study'
const PROMPT = 'Build me a pastel landscape with a cabin in fog'

// FRONT-4419: a title given to a blank chat before its first send moves onto
// the thread the server accepts, instead of falling back to the prompt text.
test.describe(
  'Agent blank chat provisional title',
  { tag: ['@cloud', '@ui'] },
  () => {
    test('keeps the title typed before the first send once the chat has a thread', async ({
      agentPanel,
      postedMessages,
    }) => {
      await agentPanel.open()
      const titleButton = (name: string) =>
        agentPanel.chatControls.getByRole('button', { name, exact: true })

      await test.step('rename the blank chat before sending', async () => {
        await titleButton(enMessages.agent.newChatTitle).click()
        const editor = agentPanel.chatControls.getByRole('textbox', {
          name: enMessages.g.rename,
        })
        await editor.fill(TYPED_TITLE)
        await editor.press('Enter')
        await expect(titleButton(TYPED_TITLE)).toBeVisible()
      })

      await test.step('send the first message', async () => {
        await agentPanel.composer.fill(PROMPT)
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        await expect(agentPanel.userMessageBubbles).toHaveText([PROMPT])
      })

      await test.step('the accepted chat keeps the typed title', async () => {
        await expect(
          agentPanel.chatControls.getByRole('button', {
            name: enMessages.agent.chatOptions,
          }),
        ).toBeVisible()
        await expect(titleButton(TYPED_TITLE)).toBeVisible()
        await expect(titleButton(PROMPT)).toHaveCount(0)
      })
    })
  },
)
