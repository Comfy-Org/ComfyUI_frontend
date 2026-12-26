import { expect, mergeTests } from '@playwright/test'

import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import {
  MESSAGE_DELTA_EVENT,
  MESSAGE_DONE_EVENT,
  addNodeBesideAgentPanel,
  agentTest
} from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, hostTelemetryFixture, webSocketFixture)
const baseline = enMessages.agent.suggestedPrompts.treatment.cloud

test.describe(
  'Agent starter prompt personalization off-state',
  { tag: ['@cloud', '@flag-off', '@ui'] },
  () => {
    test.use({
      connectWebSocketToServer: false,
      initialFeatureFlags: { enable_telemetry: true }
    })

    test('[HARNESS-V2-OFF-01] sends a static prompt without a personalization assignment and resets on new chat', async ({
      agentPanel,
      acceptedTurns,
      getAgentSocket,
      hostTelemetryWithoutBuildStamp
    }) => {
      await agentPanel.open()
      const socket = await getAgentSocket()
      const prompt = baseline[0]
      const chip = agentPanel.root.getByRole('button', {
        name: prompt,
        exact: true
      })
      await chip.click()
      await expect(agentPanel.composer).toHaveText(prompt)
      expect(acceptedTurns).toHaveLength(0)
      await agentPanel.sendButton.click()
      await agentPanel.expectUserMessages([prompt])

      for (const eventName of [
        'app:agent_starter_prompt_clicked',
        'app:agent_message_sent'
      ]) {
        await expect
          .poll(
            () =>
              hostTelemetryWithoutBuildStamp.find(
                ({ event }) => event === eventName
              )?.properties
          )
          .toBeDefined()
        const captured = hostTelemetryWithoutBuildStamp.find(
          ({ event }) => event === eventName
        )
        expect(captured?.properties).not.toHaveProperty(
          '$feature/agent-starter-prompt-personalization'
        )
      }
      expect(
        hostTelemetryWithoutBuildStamp.some(
          ({ event }) => event === 'app:agent_starter_prompt_exposure'
        )
      ).toBe(false)

      async function completeTurn(index: number) {
        await expect.poll(() => acceptedTurns.length).toBe(index + 1)
        for (const event of [MESSAGE_DELTA_EVENT, MESSAGE_DONE_EVENT]) {
          if (event === MESSAGE_DONE_EVENT)
            await expect(agentPanel.stopButton).toBeVisible()
          socket.send(
            JSON.stringify({
              ...event,
              data: {
                ...event.data,
                message_id: acceptedTurns[index].message_id
              }
            })
          )
        }
        await agentPanel.expectTurnSettled()
      }

      await completeTurn(0)
      const followUp = 'Show me another example'
      await agentPanel.sendMessage(followUp)
      await agentPanel.expectUserMessages([prompt, followUp])
      await completeTurn(1)
      await agentPanel.newChatButton.click()
      await expect(chip).toBeVisible()
      await agentPanel.expectUserMessages([])
    })

    test('[HARNESS-V2-OFF-02] keeps the static choices when an empty canvas gains a node', async ({
      agentPanel,
      comfyPage
    }) => {
      await comfyPage.nodeOps.clearGraph()
      await comfyPage.nextFrame()
      await agentPanel.open()
      await expect(agentPanel.suggestedPrompts).toHaveText(baseline)
      await addNodeBesideAgentPanel(comfyPage, 'Note')
      await expect(agentPanel.suggestedPrompts).toHaveText(baseline)
    })
  }
)
