import { closePanelInAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

import { agentConsentTelemetryTest as test } from '@e2e/fixtures/agentConsentTelemetryFixture'

test.describe(
  'Automatic consent card outcome',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      agentConsentAccepted: false,
      agentPanelInitiallyOpen: true,
    })

    test('reports a dismissal when Escape closes the automatic card', async ({
      comfyPage,
      agentPanel,
      agentConsentWrites,
      consentTelemetry,
    }) => {
      const page = comfyPage.page
      const dialog = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })

      await test.step('The automatic offer reports exactly one impression', async () => {
        await expect(dialog).toBeVisible()
        await expect
          .poll(() =>
            consentTelemetry.filter(
              (e) => e.event === 'app:agent_consent_shown',
            ),
          )
          .toEqual([
            {
              event: 'app:agent_consent_shown',
              properties: expect.objectContaining({ trigger: 'first_load' }),
            },
          ])
      })

      await test.step('Escape reports the dismissal as its own outcome', async () => {
        expect(
          consentTelemetry.filter(
            (e) => e.event === 'app:agent_consent_resolved',
          ),
        ).toEqual([])

        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)

        await expect
          .poll(() =>
            consentTelemetry.filter(
              (e) => e.event === 'app:agent_consent_resolved',
            ),
          )
          .toEqual([
            {
              event: 'app:agent_consent_resolved',
              properties: expect.objectContaining({
                decision: 'dismissed',
                save_error_shown: false,
              }),
            },
          ])
        expect(
          agentConsentWrites,
          'a dismissal is not a consent decision, so nothing is saved',
        ).toHaveLength(0)
        await expect(
          agentPanel.root,
          'the panel opened independently of consent and stays open after the dismissal',
        ).toBeVisible()
      })

      await test.step('One outcome per impression, not one per close path', async () => {
        expect(
          consentTelemetry.filter(
            (e) => e.event === 'app:agent_consent_resolved',
          ),
        ).toHaveLength(1)
      })
    })

    test('reports the same outcome when the overlay mask closes the card', async ({
      comfyPage,
      agentConsentWrites,
      consentTelemetry,
    }) => {
      const page = comfyPage.page
      const dialog = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })

      await expect(dialog).toBeVisible()
      await page
        .getByTestId('dialog-overlay')
        .click({ position: { x: 1, y: 1 } })
      await expect(dialog).toHaveCount(0)

      await expect
        .poll(() =>
          consentTelemetry
            .filter((e) => e.event === 'app:agent_consent_resolved')
            .map((e) => e.properties.decision),
        )
        .toEqual(['dismissed'])
      expect(agentConsentWrites).toHaveLength(0)
    })

    test('reports an acceptance, not a dismissal, when the card is accepted', async ({
      comfyPage,
      agentPanel,
      agentConsentWrites,
      consentTelemetry,
    }) => {
      const page = comfyPage.page
      const dialog = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })

      await expect(dialog).toBeVisible()
      await dialog
        .getByRole('button', { name: enMessages.agent.consent.accept })
        .click()
      await expect(dialog).toHaveCount(0)
      await expect(agentPanel.root).toBeVisible()

      await expect
        .poll(() =>
          consentTelemetry
            .filter((e) => e.event === 'app:agent_consent_resolved')
            .map((e) => e.properties.decision),
        )
        .toEqual(['accepted'])
      expect(agentConsentWrites).toEqual([true])
    })

    test('shows the consent card when a button-click read fails after the automatic load exit', async ({
      comfyPage,
      agentPanel,
      consentTelemetry,
    }) => {
      const page = comfyPage.page
      await page.route(
        `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
        (route) => route.fulfill({ status: 500, body: '{"code":"INTERNAL"}' }),
      )
      await comfyPage.workflow.reloadAndWaitForApp()

      await expect
        .poll(() =>
          consentTelemetry
            .filter((e) => e.event === 'app:agent_consent_offer_exited')
            .map((e) => [e.properties.stage, e.properties.exit]),
        )
        .toContainEqual(['load', 'consent_read_failed'])

      await expect(agentPanel.root).toBeVisible()
      await expect(agentPanel.openButton).toBeEnabled()
      await agentPanel.openButton.click()
      await expect(agentPanel.root).toHaveCount(0)
      await agentPanel.openButton.click()

      const dialog = page.getByRole('dialog', {
        name: enMessages.agent.consent.title,
      })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('alert')).toContainText(
        enMessages.agent.consent.loadErrorTitle,
      )
      expect(
        consentTelemetry.filter(
          (e) =>
            e.event === 'app:agent_consent_offer_exited' &&
            e.properties.stage === 'request',
        ),
      ).toEqual([])
      await expect(agentPanel.root).toHaveCount(0)
    })
  },
)

const heldConsentReadTest = test.extend<{
  releaseConsentRead: () => void
}>({
  releaseConsentRead: [
    async ({ page }, use) => {
      let release = () => {}
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route(
        `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
        async (route) => {
          await released
          await route.fallback()
        },
      )
      await use(release)
      release()
    },
    { auto: true },
  ],
})

heldConsentReadTest.describe(
  'Late automatic consent offer after a close',
  { tag: ['@cloud', '@ui'] },
  () => {
    heldConsentReadTest.use({ agentConsentAccepted: false })

    heldConsentReadTest(
      'keeps the card closed when the offer arrives after the user closed the panel',
      async ({
        comfyPage,
        agentPanel,
        agentConsentReads,
        consentTelemetry,
        releaseConsentRead,
      }) => {
        const dialog = comfyPage.page.getByRole('dialog', {
          name: enMessages.agent.consent.title,
        })

        await heldConsentReadTest.step(
          'Activation opens the panel while the consent read is still pending',
          async () => {
            await expect(agentPanel.root).toBeVisible()
            await expect(dialog).toHaveCount(0)
            expect(agentConsentReads).toEqual([])
          },
        )

        await heldConsentReadTest.step(
          'The user closes the panel before the offer arrives',
          async () => {
            await agentPanel.close()
          },
        )

        await heldConsentReadTest.step(
          'The late offer ends without showing the card',
          async () => {
            releaseConsentRead()
            await expect
              .poll(() =>
                consentTelemetry
                  .filter(
                    (e) =>
                      e.event === 'app:agent_consent_offer_exited' ||
                      e.event === 'app:agent_consent_shown',
                  )
                  .map((e) => [e.event, e.properties.exit ?? null]),
              )
              .toEqual([
                [
                  'app:agent_consent_offer_exited',
                  'activation_window_complete',
                ],
              ])
            await expect(dialog).toHaveCount(0)
            await expect(agentPanel.root).toHaveCount(0)
          },
        )

        await heldConsentReadTest.step(
          'The Agent button still asks for consent',
          async () => {
            await agentPanel.openButton.click()
            await expect(dialog).toBeVisible()
            await expect(agentPanel.root).toHaveCount(0)
          },
        )
      },
    )
  },
)

heldConsentReadTest.describe(
  'Late automatic consent offer after a close in another tab',
  { tag: ['@cloud', '@ui'] },
  () => {
    heldConsentReadTest.use({ agentConsentAccepted: false })

    heldConsentReadTest(
      'keeps a pending card closed after another tab closes the panel again',
      async ({
        comfyPage,
        agentPanel,
        consentTelemetry,
        releaseConsentRead,
      }) => {
        const page = comfyPage.page
        const dialog = agentPanel.consentDialog

        await heldConsentReadTest.step(
          'Activation opens the panel while the consent read is still pending',
          async () => {
            await expect(agentPanel.root).toBeVisible()
            await expect(dialog).toHaveCount(0)
          },
        )

        await heldConsentReadTest.step(
          'Another tab closes the panel and saves the answer',
          async () => {
            await page.evaluate(() => {
              localStorage.setItem('Comfy.AgentPanel.autoOpenEnded', 'true')
            })
            await closePanelInAnotherTab(page)
            await expect(agentPanel.root).toHaveCount(0)
          },
        )

        await heldConsentReadTest.step(
          'The late offer ends without showing the card',
          async () => {
            releaseConsentRead()
            await expect
              .poll(() =>
                consentTelemetry
                  .filter(
                    (e) =>
                      e.event === 'app:agent_consent_offer_exited' ||
                      e.event === 'app:agent_consent_shown',
                  )
                  .map((e) => [e.event, e.properties.exit ?? null]),
              )
              .toEqual([
                [
                  'app:agent_consent_offer_exited',
                  'activation_window_complete',
                ],
              ])
            await expect(dialog).toHaveCount(0)
            await expect(agentPanel.root).toHaveCount(0)
          },
        )

        await heldConsentReadTest.step(
          'The Agent button still asks for consent',
          async () => {
            await agentPanel.openButton.click()
            await expect(dialog).toBeVisible()
            await expect(agentPanel.root).toHaveCount(0)
          },
        )
      },
    )
  },
)
