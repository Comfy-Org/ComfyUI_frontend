import { expect } from '@playwright/test'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'

test.describe(
  'Agent widget value vs a remote frame',
  { tag: ['@cloud', '@widget', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: 'agent-rec-replace-prompt-encoder' })

    const NEW_NODE_ID = '4181654812796082'
    const APPENDED = ' at sunset, golden hour, cinematic lighting'

    test('typing into a prompt widget survives a doc frame that resyncs it right after the run', async ({
      agentConversation,
    }) => {
      test.setTimeout(60_000)
      await agentConversation.runTurns()

      const field = agentConversation.vueNodes
        .getNodeLocator(NEW_NODE_ID)
        .getByLabel('text', { exact: true })
      await expect(field).toHaveValue('a photo of a pier')

      await field.click()
      await field.press('End')

      const TYPED_BEFORE_RESYNC = APPENDED.slice(0, 5)
      const TYPED_WHILE_RESYNC_LANDS = APPENDED.slice(5)
      await field.pressSequentially(TYPED_BEFORE_RESYNC, { delay: 20 })

      const typing = field.pressSequentially(TYPED_WHILE_RESYNC_LANDS, {
        delay: 20,
      })
      void agentConversation.resyncWidget(NEW_NODE_ID, 'text')
      await typing

      const finalValue = await field.inputValue()
      await test.info().attach('typed-vs-final.txt', {
        body: `typed: a photo of a pier${APPENDED}\nfinal: ${finalValue}`,
        contentType: 'text/plain',
      })
      await test.info().attach('widget-after-race.png', {
        body: await agentConversation.vueNodes
          .getNodeLocator(NEW_NODE_ID)
          .screenshot(),
        contentType: 'image/png',
      })

      await expect(field).toHaveValue(`a photo of a pier${APPENDED}`)
    })

    test('a later remote value held back behind an edit shows once the edit is acknowledged', async ({
      agentConversation,
    }) => {
      await agentConversation.runTurns()

      const LOCAL = 'a photo of a pier at dawn'
      const REMOTE = 'a photo of a pier at night'
      const field = agentConversation.vueNodes
        .getNodeLocator(NEW_NODE_ID)
        .getByLabel('text', { exact: true })
      await expect(field).toHaveValue('a photo of a pier')

      await field.fill(LOCAL)
      await expect
        .poll(() => agentConversation.heldHumanOpCount())
        .toBeGreaterThan(0)

      const acknowledge =
        await agentConversation.releaseHeldHumanOpsBehindHostWrite([
          {
            op: 'set_widget',
            node_id: NEW_NODE_ID,
            widget: 'text',
            value: REMOTE,
            old: LOCAL,
          },
        ])
      await expect(field).toHaveValue(LOCAL)

      acknowledge()
      await expect(field).toHaveValue(REMOTE)
    })
  },
)
