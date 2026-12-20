import assert from 'node:assert/strict'

import type { ElementHandle } from '@playwright/test'
import { expect } from '@playwright/test'

import { agentConsentTest as test } from '@e2e/fixtures/agentConsentFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { sentTurn } from '@e2e/tests/agent/agentPanelMocks'

test.describe('Ask agent about errors', { tag: ['@cloud', '@ui'] }, () => {
  test.use({
    agentConsentAccepted: false,
    initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
    initialLocalStorage: {
      'Comfy.AgentConsent.IntroductionResponded.test-user-e2e.ws-personal':
        'true',
    },
  })

  test('asks for consent before the panel opens and attaches the error only after Agree', async ({
    comfyPage,
    agentConsentWrites,
    postedMessages,
  }) => {
    const page = comfyPage.page
    const agentPanel = new AgentPanel(page)
    const panel = agentPanel.root
    const dialog = agentPanel.consentDialog
    const overlay = page.getByTestId(TestIds.dialogs.errorOverlay)
    const askAgent = overlay.getByTestId('error-overlay-ask-agent')
    const chip = page.getByTestId('error-reference-chip')

    await expect(panel).toBeVisible()
    await agentPanel.close()
    await comfyPage.workflow.loadWorkflow('missing/missing_nodes')
    await expect(overlay).toBeVisible()
    await page.mouse.move(400, 400)
    await expectElementScreenshot(overlay, 'ask-agent-error-toast.png')

    await test.step('Skip leaves the panel closed with nothing attached', async () => {
      await askAgent.click()
      await expect(dialog).toBeVisible()
      await expect(panel).toHaveCount(0)

      await agentPanel.consentRejectButton.click()
      await expect(dialog).toHaveCount(0)
      await expect(panel).toHaveCount(0)
      expect(agentConsentWrites).toHaveLength(0)
    })

    await test.step('Agree opens the panel with the error in the composer', async () => {
      await comfyPage.workflow.loadWorkflow('missing/missing_nodes')
      await expect(overlay).toBeVisible()
      await askAgent.click()
      await agentPanel.consentAcceptButton.click()

      await expect(dialog).toHaveCount(0)
      await expect(panel).toBeVisible()
      await expect(chip).toBeVisible()
      await expect(agentPanel.composer).toBeFocused()
      await expectElementScreenshot(chip, 'ask-agent-error-reference-chip.png')
    })

    await test.step('Repeat clicks on the persistent errors-footer control reuse the chip slot', async () => {
      const composerText = () => agentPanel.composer.innerText()
      const attachedChip = async () => {
        const handle = await chip.elementHandle()
        assert(handle)
        return handle
      }
      const reattached = async (previous: ElementHandle) => {
        await expect
          .poll(() => previous.evaluate((element) => !element.isConnected))
          .toBe(true)
        await previous.dispose()
      }

      await page.keyboard.type(' more context')
      await openErrorsTab(comfyPage)
      const footerAskAgent = page.getByTestId('errors-footer-ask-agent')

      const beforeFirstClick = await attachedChip()
      await footerAskAgent.click()
      await reattached(beforeFirstClick)
      await expect(chip).toHaveCount(1)
      const textAfterFirstClick = await composerText()

      const beforeSecondClick = await attachedChip()
      await footerAskAgent.click()
      await reattached(beforeSecondClick)
      await expect(chip).toHaveCount(1)
      expect(await composerText()).toBe(textAfterFirstClick)
    })

    await test.step('Sending carries the error identity in a Ref line', async () => {
      await page.keyboard.type('why?')
      await agentPanel.sendButton.click()

      await expect.poll(() => postedMessages.length).toBe(1)
      const refLine = sentTurn(postedMessages)
        .content.split('\n')
        .find((line) => line.trimStart().startsWith('Ref: '))
      expect(refLine).toBeDefined()
      expect(JSON.parse(refLine!.trim().slice('Ref: '.length))).toMatchObject({
        catalog_id: 'missing_node',
        node_type: 'UNKNOWN NODE',
      })
    })
  })
})

test.describe(
  'Ask agent about an unresolved missing model',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
      objectInfo: 'server',
    })

    test('preserves the workflow and attaches only the model without a direct remedy', async ({
      comfyPage,
    }) => {
      const page = comfyPage.page
      const agentPanel = new AgentPanel(page)

      await comfyPage.workflow.loadWorkflow(
        'missing/cloud_missing_model_import_sections',
      )
      const overlay = page.getByTestId(TestIds.dialogs.errorOverlay)
      await expect(overlay).toBeVisible()
      await overlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()

      const group = page.getByTestId(TestIds.dialogs.missingModelsGroup)
      const unsupported = group.getByTestId(
        TestIds.dialogs.missingModelUnsupportedSection,
      )
      await expect(
        unsupported.getByTestId(TestIds.dialogs.missingModelImport),
      ).toHaveCount(0)
      await expect(
        unsupported.getByTestId(TestIds.dialogs.missingModelDownload),
      ).toHaveCount(0)

      const askAgent = unsupported.getByTestId('missing-model-ask-agent')
      await expect(askAgent).toHaveAccessibleName(
        'Ask agent about cloud_unknown_model.safetensors',
      )
      const workflowBefore =
        await comfyPage.nodeOps.getSerializedGraphWithoutViewport()

      await askAgent.click()

      const chip = page.getByTestId('error-reference-chip')
      await expect(agentPanel.root).toBeVisible()
      await expect(chip).toContainText('cloud_unknown_model.safetensors')
      await expect(chip).toHaveAttribute(
        'title',
        'Missing model "cloud_unknown_model.safetensors" (widget image)',
      )
      expect(
        await comfyPage.nodeOps.getSerializedGraphWithoutViewport(),
      ).toEqual(workflowBefore)
    })
  },
)
