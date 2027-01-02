import { agentConsentTelemetryTest as telemetryTest } from '@e2e/fixtures/agentConsentTelemetryFixture'
import { agentStorageScope } from '@e2e/fixtures/utils/agentStorageScope'
import { savedChatTest } from '@e2e/tests/agent/agentActivationConsentFixture'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

test.describe(
  'Agent activation consent boundary',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      agentConsentAccepted: false,
      initialLocalStorage: {
        'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
          'true',
        [StorageKeys.agentOnboarded(agentStorageScope())]: 'true',
      },
    })

    test('opens before consent and resumes the held first send exactly once', async ({
      agentConsentSave,
      agentConsentWrites,
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      await expect(agentPanel.root).toBeVisible()
      await expect(agentPanel.openButton).toHaveAttribute(
        'aria-pressed',
        'true',
      )

      await agentPanel.composer.fill('Build a product photo workflow')
      await agentPanel.sendButton.click()

      const dialog = comfyPage.page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      await expect(dialog).toBeVisible()
      await expect(agentPanel.userMessageBubbles).toHaveText([
        'Build a product photo workflow',
      ])
      await expect(agentPanel.sendingSpinner).toBeVisible()
      expect(postedMessages).toHaveLength(0)

      let releaseConsentSave = () => {}
      agentConsentSave.pending = new Promise<void>((resolve) => {
        releaseConsentSave = resolve
      })
      await dialog
        .getByRole('button', { name: enMessages.agent.consent.accept })
        .click()

      await expect.poll(() => agentConsentWrites).toEqual([true])
      expect(postedMessages).toHaveLength(0)
      releaseConsentSave()

      await expect(dialog).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText('')
      await expect.poll(() => postedMessages).toHaveLength(1)
    })

    test('keeps a cancelled held draft unsent and lets the user retry', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const page = comfyPage.page
      await agentPanel.composer.fill('Build a product photo workflow')
      await agentPanel.sendButton.click()

      const dialog = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      await expect(dialog).toBeVisible()
      await expect(agentPanel.userMessageBubbles).toHaveText([
        'Build a product photo workflow',
      ])
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121#discussion_r5065034224
      await page.keyboard.press('Escape')
      await expect(
        agentPanel.root.getByText(enMessages.agent.consent.skippedSend),
      ).toBeVisible()

      await expect(dialog).toHaveCount(0)
      expect(postedMessages).toHaveLength(0)
      await expect(agentPanel.userMessageBubbles).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText(
        'Build a product photo workflow',
      )

      await agentPanel.sendButton.click()
      await expect(dialog).toBeVisible()
      await dialog
        .getByRole('button', { name: enMessages.agent.consent.accept })
        .click()
      await expect.poll(() => postedMessages).toHaveLength(1)
    })

    // FRONT-4420: https://linear.app/comfyorg/issue/FRONT-4420
    // https://linear.app/comfyorg/issue/FRONT-5473
    test('FRONT-5473 forgets Skip when the draft is discarded', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const { topbar } = comfyPage.menu
      const dialog = comfyPage.page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      const notice = agentPanel.root.getByRole('status').filter({
        hasText: enMessages.agent.consent.skippedSend,
      })
      await agentPanel.composer.fill('Build a product photo workflow')
      await agentPanel.sendButton.click()
      await dialog
        .getByRole('button', { name: enMessages.agent.consent.reject })
        .click()
      await expect(notice).toBeVisible()
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121#discussion_r5066234252
      await agentPanel.composer.click()
      await comfyPage.page.keyboard.press('ControlOrMeta+a')
      await comfyPage.page.keyboard.press('Backspace')
      await expect(agentPanel.composer).toHaveText('')
      await expect(agentPanel.userMessageBubbles).toHaveCount(0)
      expect(postedMessages).toHaveLength(0)
      await expect(agentPanel.sendButton).toBeDisabled()
      await expect.soft(notice).toHaveCount(0)
      await agentPanel.composer.fill('Explain the selected node')
      await expect.soft(notice).toHaveCount(0)
      await topbar.newWorkflowButton.click()
      await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow (2)')
      await comfyPage.newTabStart.dismiss()
      await expect(notice).toHaveCount(0)
      await topbar.getTab(0).click()
      await expect(topbar.getActiveTab()).toHaveText('Unsaved Workflow')
      await expect(agentPanel.composer).toHaveText('Explain the selected node')
      await expect(notice).toHaveCount(0)
      await agentPanel.sendButton.click()
      await expect(dialog).toBeVisible()
      expect(postedMessages).toHaveLength(0)
    })

    // https://linear.app/comfyorg/issue/FRONT-5473
    test('FRONT-5473 explains a skipped send and posts once after consent', async ({
      acceptedTurns,
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const page = comfyPage.page
      const dialog = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      await agentPanel.composer.fill('Build a product photo workflow')
      await agentPanel.sendButton.click()
      await expect(dialog).toBeVisible()

      await dialog
        .getByRole('button', { name: enMessages.agent.consent.reject })
        .click()

      await expect(dialog).toHaveCount(0)
      await expect(agentPanel.userMessageBubbles).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText(
        'Build a product photo workflow',
      )
      await expect(agentPanel.sendingSpinner).toHaveCount(0)
      await expect(agentPanel.sendButton).toBeEnabled()
      const notice = agentPanel.root.getByRole('status').filter({
        hasText:
          'The Agent needs your OK before it can reply. Send again to choose.',
      })
      await expect.soft(notice).toBeVisible()
      expect(acceptedTurns).toHaveLength(0)
      expect(postedMessages).toHaveLength(0)

      await agentPanel.sendButton.click()
      await expect(dialog).toBeVisible()
      await expect(notice).toHaveCount(0)
      expect(acceptedTurns).toHaveLength(0)
      await dialog
        .getByRole('button', { name: enMessages.agent.consent.accept })
        .click()

      await expect.poll(() => postedMessages).toHaveLength(1)
      await expect(agentPanel.userMessageBubbles).toHaveText([
        'Build a product photo workflow',
      ])
      await expect(agentPanel.composer).toHaveText('')
      expect(postedMessages).toHaveLength(1)
      await expect.poll(() => acceptedTurns.length).toBe(1)
    })
  },
)

telemetryTest.describe(
  'Agent activation post-consent billing refresh',
  { tag: ['@cloud', '@ui'] },
  () => {
    telemetryTest.use({
      agentConsentAccepted: false,
      initialLocalStorage: {
        'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
          'true',
        [StorageKeys.agentOnboarded(agentStorageScope())]: 'true',
      },
    })

    telemetryTest(
      'keeps a funded new user free of the standing paywall through the acceptance refresh',
      async ({
        agentBilling,
        agentPanel,
        comfyPage,
        consentTelemetry,
        postedMessages,
      }) => {
        const page = comfyPage.page
        const paywall = agentPanel.creditsExhaustedPaywall
        const dialog = page.getByRole('dialog', {
          name: enMessages.agent.consent.title,
        })

        await agentBilling.waitForInitialStatusResponse()
        agentBilling.setFundingState('exhausted')
        const exhaustedStatus = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            new URL(response.url()).pathname === '/api/billing/status',
        )
        await comfyPage.workflow.reloadAndWaitForApp()
        await exhaustedStatus

        const acceptanceRefresh = agentBilling.holdNextFundedRefresh()
        await agentPanel.composer.fill('Build a product photo workflow')
        await agentPanel.sendButton.click()
        await expect(dialog).toBeVisible()

        agentBilling.setFundingState('funded')
        await dialog
          .getByRole('button', { name: enMessages.agent.consent.accept })
          .click()
        await acceptanceRefresh.entered

        try {
          await expect.poll(() => postedMessages).toHaveLength(1)
          await expect(paywall).toHaveCount(0)
          expect(
            consentTelemetry.filter(
              ({ event, properties }) =>
                event === 'app:agent_paywall_shown' &&
                properties.surface === 'credits_exhausted',
            ),
          ).toEqual([])
        } finally {
          acceptanceRefresh.release()
        }

        await acceptanceRefresh.completed
        await expect(paywall).toHaveCount(0)
        expect(
          consentTelemetry.filter(
            ({ event, properties }) =>
              event === 'app:agent_paywall_shown' &&
              properties.surface === 'credits_exhausted',
          ),
        ).toEqual([])
      },
    )

    telemetryTest(
      'keeps the standing paywall hidden while a late free grant lands after the acceptance read',
      async ({ agentBilling, agentPanel, comfyPage, consentTelemetry }) => {
        const page = comfyPage.page
        const paywall = agentPanel.creditsExhaustedPaywall
        const dialog = page.getByRole('dialog', {
          name: enMessages.agent.consent.title,
        })
        const billingStatusRead = () =>
          page.waitForResponse(
            (response) =>
              response.request().method() === 'GET' &&
              new URL(response.url()).pathname === '/api/billing/status',
          )

        await agentBilling.waitForInitialStatusResponse()
        agentBilling.setFundingState('exhausted')
        const exhaustedStatus = billingStatusRead()
        await comfyPage.workflow.reloadAndWaitForApp()
        await exhaustedStatus

        await agentPanel.composer.fill('Build a product photo workflow')
        await agentPanel.sendButton.click()
        await expect(dialog).toBeVisible()

        const acceptanceRead = billingStatusRead()
        await dialog
          .getByRole('button', { name: enMessages.agent.consent.accept })
          .click()
        await acceptanceRead
        const grantRead = billingStatusRead()
        agentBilling.setFundingState('funded')
        await expect(paywall).toHaveCount(0)
        await grantRead
        await expect(paywall).toHaveCount(0)
        expect(
          consentTelemetry.filter(
            ({ event, properties }) =>
              event === 'app:agent_paywall_shown' &&
              properties.surface === 'credits_exhausted',
          ),
        ).toEqual([])
      },
    )
  },
)

test.describe(
  'Fresh signed-in Agent: the launch card, then the coach',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ agentConsentAccepted: false, agentOnboardingCompleted: false })

    test('shows the card over the opened panel and runs the coach after Agree', async ({
      agentPanel,
      agentConsentWrites,
      comfyPage,
      postedMessages,
    }) => {
      const page = comfyPage.page
      const consent = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      const coach = page.getByRole('dialog', {
        name: enMessages.agent.coachTitle,
      })

      await test.step('The launch card appears over Agent', async () => {
        await expect(agentPanel.root).toBeVisible()
        await expect(consent).toBeVisible()
        await expect(coach).toHaveCount(0)
      })

      await test.step('Agree saves consent and starts the coach', async () => {
        await consent
          .getByRole('button', { name: enMessages.agent.consent.accept })
          .click()
        await expect(consent).toHaveCount(0)
        await expect(coach).toBeVisible()
        expect(agentConsentWrites).toEqual([true])
      })

      await test.step('Skipping the coach permits one send without another consent card', async () => {
        await coach.getByRole('button', { name: enMessages.agent.skip }).click()
        await agentPanel.sendMessage('Build a product photo workflow')
        await expect.poll(() => postedMessages).toHaveLength(1)
        await expect(consent).toHaveCount(0)
      })
    })
  },
)

test.describe(
  'Signed-in Agent who skipped the launch card: consent and tour sequencing on Send',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      agentConsentAccepted: false,
      agentOnboardingCompleted: false,
      initialLocalStorage: {
        'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
          'true',
      },
    })

    test('sends the first message after consent is saved while the tour is still open', async ({
      agentConsentSave,
      agentConsentWrites,
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const page = comfyPage.page
      const coach = page.getByRole('dialog', {
        name: enMessages.agent.coachTitle,
      })
      let finishConsentSave!: () => void
      agentConsentSave.pending = new Promise<void>((resolve) => {
        finishConsentSave = resolve
      })

      await agentPanel.composer.fill('Build a product photo workflow')
      await agentPanel.sendButton.click()
      await expect(agentPanel.consentDialog).toBeVisible()
      try {
        await agentPanel.consentAcceptButton.click()
        await expect.poll(() => agentConsentWrites).toEqual([true])
        await expect(agentPanel.consentAcceptButton).toBeDisabled()
        expect(postedMessages).toHaveLength(0)
      } finally {
        finishConsentSave()
      }

      await expect(agentPanel.consentDialog).toHaveCount(0)
      await expect(coach).toBeVisible()
      await expect.poll(() => postedMessages).toHaveLength(1)
      expect(JSON.parse(postedMessages[0])).toMatchObject({
        content: 'Build a product photo workflow',
      })
      await expect(agentPanel.sendingSpinner).toHaveCount(0)
    })

    test('keeps the submitted message when App Mode defers the active tour', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      const page = comfyPage.page
      const consent = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      const coach = page.getByRole('dialog', {
        name: enMessages.agent.coachTitle,
      })

      await agentPanel.composer.fill('Build a product photo workflow')
      await agentPanel.sendButton.click()
      await consent
        .getByRole('button', { name: enMessages.agent.consent.accept })
        .click()

      await expect(coach).toBeVisible()
      await expect.poll(() => postedMessages).toHaveLength(1)
      await comfyPage.command.executeCommand('Comfy.ToggleLinear')

      await expect(coach).toHaveCount(0)
      await expect.poll(() => postedMessages).toHaveLength(1)
    })
  },
)

test.describe(
  'Agent activation with existing consent',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ agentConsentAccepted: true })

    test('opens on activation and sends without another consent prompt', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      await expect(agentPanel.root).toBeVisible()
      await agentPanel.composer.fill('Build a product photo workflow')
      await agentPanel.sendButton.click()

      await expect(
        comfyPage.page.getByRole('dialog', {
          name: enMessages.agent.consent.title,
        }),
      ).toHaveCount(0)
      await expect(agentPanel.composer).toHaveText('')
      await expect.poll(() => postedMessages).toHaveLength(1)
      expect(JSON.parse(postedMessages[0])).toMatchObject({
        content: 'Build a product photo workflow',
        client_message_id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        ),
        client_version: expect.stringMatching(
          /^(?=.{1,64}$)[A-Za-z0-9.-]+\+([0-9a-f]{40}|unknown)$/,
        ),
      })
    })
  },
)

test.describe(
  'Agent activation with a persisted open preference',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      agentConsentAccepted: false,
      agentPanelInitiallyOpen: true,
      initialLocalStorage: {
        'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
          'true',
      },
    })

    test('keeps the restored panel visible before consent', async ({
      agentPanel,
    }) => {
      await expect(agentPanel.root).toBeVisible()
      await expect(agentPanel.openButton).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121
savedChatTest.describe('Saved chat consent', { tag: ['@cloud', '@ui'] }, () => {
  savedChatTest.use({
    agentConsentAccepted: false,
    initialLocalStorage: {
      'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
        'true',
      [StorageKeys.agentOnboarded(agentStorageScope())]: 'true',
    },
  })
  savedChatTest(
    'FRONT-5473 keeps Skip out of another saved draft',
    async ({ agentPanel, comfyPage, postedMessages }) => {
      const { page } = comfyPage
      const dialog = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      const notice = agentPanel.root
        .getByRole('status')
        .filter({ hasText: enMessages.agent.consent.skippedSend })
      await agentPanel.openChatFromHistory('Saved chat')
      await agentPanel.expectUserMessages(['Build a duck'])
      await agentPanel.composer.fill('Saved draft')
      await agentPanel.newChatButton.click()
      await expect(agentPanel.composer).toHaveText('')
      await agentPanel.composer.fill('Another request')
      await agentPanel.sendButton.click()
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(agentPanel.composer).toHaveText('Another request')
      await expect(notice).toBeVisible()
      await agentPanel.sendButton.click()
      await dialog
        .getByRole('button', { name: enMessages.agent.consent.reject })
        .click()
      await expect(notice).toBeVisible()
      await agentPanel.openChatFromHistory('Saved chat')
      await expect(agentPanel.composer).toHaveText('Saved draft')
      await expect(notice).toHaveCount(0)
      expect(postedMessages).toHaveLength(0)
    },
  )
})
