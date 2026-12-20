import { expect, mergeTests } from '@playwright/test'

import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, hostTelemetryFixture, webSocketFixture)

test.describe('Agent starter prompt baseline', { tag: '@cloud' }, () => {
  test.use({
    connectWebSocketToServer: false,
    initialFeatureFlags: {
      enable_telemetry: true,
    },
    agentRemoteConfig: {
      'agent-starter-prompt-set': 'control',
    },
  })

  test('renders and attributes the winning static prompt without the retired flag', async ({
    agentPanel,
    hostTelemetryWithoutBuildStamp,
  }) => {
    const prompt = enMessages.agent.suggestedPrompts.treatment.cloud[0]

    await agentPanel.open()
    await agentPanel.root.getByRole('button', { name: prompt }).click()
    await expect(agentPanel.composer).toHaveText(prompt)
    await agentPanel.sendButton.click()

    await expect
      .poll(() =>
        hostTelemetryWithoutBuildStamp.find(
          ({ event }) => event === 'app:agent_starter_prompt_clicked',
        ),
      )
      .toBeDefined()
    const clickEvent = hostTelemetryWithoutBuildStamp.find(
      ({ event }) => event === 'app:agent_starter_prompt_clicked',
    )
    expect(clickEvent?.properties).not.toHaveProperty(
      '$feature/agent-starter-prompt-set',
    )
    expect(
      hostTelemetryWithoutBuildStamp.find(
        ({ event }) => event === 'app:agent_starter_prompt_exposure',
      ),
    ).toBeUndefined()
    await expect
      .poll(() =>
        hostTelemetryWithoutBuildStamp.find(
          ({ event }) => event === 'app:agent_message_sent',
        ),
      )
      .toBeDefined()
    expect(
      hostTelemetryWithoutBuildStamp.find(
        ({ event }) => event === 'app:agent_message_sent',
      )?.properties,
    ).not.toHaveProperty('$feature/agent-starter-prompt-set')
  })
})
