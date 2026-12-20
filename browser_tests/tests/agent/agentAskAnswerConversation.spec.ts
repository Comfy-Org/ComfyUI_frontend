import type { Locator, Page } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import type { AskTurnOptions } from '@e2e/fixtures/agentAskTurnFixture'
import { agentAskTest } from '@e2e/fixtures/agentAskTurnFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  ASK_WORKFLOW_ID,
  answerPath,
  askIdFor,
  askTurnIds,
  singleChoiceQuestionFrame,
} from '@e2e/fixtures/data/agent/agentAskFrames'
import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import {
  capturedProperties,
  hostTelemetryFixture,
} from '@e2e/fixtures/hostTelemetryFixture'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { nextFrame } from '@e2e/fixtures/utils/timing'

const test = mergeTests(agentAskTest, hostTelemetryFixture)
const origin = 'Landscape chat'
const other = 'Portrait chat'
const otherThread = '873d2a41-ea20-472d-bf32-e8d115183932'
const originalPrompt = 'Paint a landscape.'
const otherPrompt = 'Adjust the portrait lighting.'
const question = 'Which style should I use?'
const askId = askIdFor('call-style')
const askTurnOptions: AskTurnOptions = {
  settings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
  features: { enable_telemetry: true },
}
const terminalFailures = [
  {
    status: 403,
    // The REST client deduplicates the session report for a 403. The refusal
    // copy and retired question below verify the Ask handler itself ran.
    report: 'agent_api_auth_rejected',
    notice: enMessages.agent.runApproval.answerFailed,
    cardText: enMessages.agent.askUser.retired,
  },
  {
    status: 400,
    report: 'agent_ask_answer_failed',
    notice: enMessages.agent.runApproval.answerUncertain,
    cardText: enMessages.agent.askUser.unconfirmed,
  },
]

async function dismissBootWarning(overlay: Locator): Promise<void> {
  const warning = overlay.filter({
    hasText: enMessages.errorOverlay.missingNodesOnCloud,
  })
  if (await warning.isVisible())
    await warning.getByTestId(TestIds.dialogs.errorOverlayDismiss).click()
  await expect(overlay).toBeHidden()
}

async function expectAnswerError(page: Page, overlay: Locator, notice: string) {
  await expect(overlay).toBeVisible()
  await overlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
  await expect(page.getByText(notice, { exact: true })).toBeVisible()
}

test.describe(
  'Ask answer failure conversation ownership',
  { tag: ['@cloud', '@agent'] },
  () => {
    for (const { status, report, notice, cardText } of terminalFailures)
      test(
        `an answer failure (${status}) arrives only in the conversation that sent it`,
        {
          annotation: {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/16949',
          },
        },
        async ({
          page,
          startAskTurn,
          hostErrorReports,
          hostTelemetryWithoutBuildStamp,
        }) => {
          const {
            panel,
            send,
            questionCard,
            answer,
            refuseAnswer,
            holdAnswer,
          } = await startAskTurn(originalPrompt, 'auto', askTurnOptions)
          const agentPanel = new AgentPanel(page)
          const overlay = page.getByTestId(TestIds.dialogs.errorOverlay)
          await dismissBootWarning(overlay)
          const card = questionCard(question)
          const submit = card.getByRole('button', { name: enMessages.g.submit })
          await page.route('**/api/agent/threads?*', (route) =>
            route.fulfill(
              jsonRoute(
                agentThreadPage([
                  agentThreadSummary(askTurnIds.thread_id, origin, {
                    workflow_id: ASK_WORKFLOW_ID,
                  }),
                  agentThreadSummary(otherThread, other, {
                    workflow_id: ASK_WORKFLOW_ID,
                  }),
                ]),
              ),
            ),
          )
          await page.route(
            `**/api/agent/threads/${otherThread}/messages`,
            (route) =>
              route.fulfill(
                jsonRoute(
                  agentUserTranscript(
                    otherThread,
                    ASK_WORKFLOW_ID,
                    otherPrompt,
                  ),
                ),
              ),
          )
          await refuseAnswer(askId, status)
          const releaseAnswer = await holdAnswer(askId)

          await test.step('submit the answer and leave while its response is pending', async () => {
            send(singleChoiceQuestionFrame(askId, question))
            const submitted = page.waitForRequest(
              (request) =>
                decodeURIComponent(new URL(request.url()).pathname) ===
                answerPath(askId),
            )
            await answer(question, 'Oil painting')
            await submitted
            await expect(submit).toBeDisabled()
            await agentPanel.openChatFromHistory(other)
            await expect(
              panel.getByText(otherPrompt, { exact: true }),
            ).toBeVisible()
            await expect(card).toHaveCount(0)
          })

          await test.step('the failed answer is reported while the other chat stays free of the error', async () => {
            releaseAnswer()
            await expect
              .poll(() =>
                hostErrorReports.map(({ properties }) => properties.error_type),
              )
              .toContain(report)
            await expect
              .poll(() =>
                capturedProperties(
                  hostTelemetryWithoutBuildStamp,
                  'app:agent_error',
                ),
              )
              .toContainEqual(
                expect.objectContaining({ error_class: 'ask_answer_failed' }),
              )
            // The handler settles the Ask synchronously after reporting. Let
            // Vue render that update before checking the away conversation.
            await nextFrame(page)
            await expect(overlay).toBeHidden()
          })

          await test.step('returning to the original chat shows the error and the settled question', async () => {
            await agentPanel.openChatFromHistory(origin)
            await expect(
              panel.getByText(originalPrompt, { exact: true }),
            ).toBeVisible()
            await expectAnswerError(page, overlay, notice)
            await expect(card).toContainText(cardText)
            await expect(submit).toHaveCount(0)
          })
        },
      )

    test('a rejected answer shows its error and reopens the question in the current chat', async ({
      page,
      startAskTurn,
      hostErrorReports,
    }) => {
      const { send, questionCard, answer, refuseAnswer } = await startAskTurn(
        originalPrompt,
        'auto',
        askTurnOptions,
      )
      const card = questionCard(question)
      await refuseAnswer(askId, 422)
      send(singleChoiceQuestionFrame(askId, question))

      const overlay = page.getByTestId(TestIds.dialogs.errorOverlay)
      await dismissBootWarning(overlay)
      await answer(question, 'Oil painting')

      await expect
        .poll(() =>
          hostErrorReports.map(({ properties }) => properties.error_type),
        )
        .toContain('agent_ask_answer_rejected')
      await expectAnswerError(
        page,
        overlay,
        enMessages.agent.askUser.answerRejected,
      )
      await expect(
        card.getByRole('radio', { name: 'Oil painting' }),
      ).toBeEnabled()
    })
  },
)
