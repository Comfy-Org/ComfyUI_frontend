import { expect } from '@playwright/test'

import type { AgentAnswerAccepted } from '@comfyorg/ingest-types'
import { zAgentAnswerRequest } from '@comfyorg/ingest-types/zod'

import {
  agentExecutionStoryTest as test,
  runToolCallFrame,
  settleStoryTurn,
  startStoryTurn,
} from '@e2e/tests/agent/agentExecutionStoryFixture'
import { QueuePanel } from '@e2e/fixtures/components/QueuePanel'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import {
  MESSAGE_ID,
  SOURCE_NODE_ID,
  THREAD_ID,
  WORKFLOW_ID,
} from '@e2e/fixtures/data/agent/agentCrdtMultiAutogrowRealignFixture'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

const JOB_ID = 'agent-golden-path-run-1'
const OUTPUT_FILENAME = 'agent-golden-path-out.png'
const ASK_ID = `${MESSAGE_ID}:call-run`
const ANSWER_PATH = `/api/agent/threads/${THREAD_ID}/asks/${encodeURIComponent(ASK_ID)}/answer`

const ids = { message_id: MESSAGE_ID, thread_id: THREAD_ID }

test.describe(
  'Agent golden path',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test('"run it" submits the workflow and shows me the output', async ({
      rig: { harness, execution },
      page,
    }) => {
      const answers: { method: string; path: string; selected: string[] }[] = []
      await page.route('**/api/agent/threads/*/asks/*/answer', (route) => {
        const body = zAgentAnswerRequest.parse(route.request().postDataJSON())
        answers.push({
          method: route.request().method(),
          path: new URL(route.request().url()).pathname,
          selected: body.selected,
        })
        const accepted: AgentAnswerAccepted = {
          status: 'answered',
          selected: body.selected,
        }
        return route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify(accepted),
        })
      })

      await startStoryTurn(harness, 'run it')

      harness.hostSocket.send({
        type: 'agent_ask',
        data: {
          ...ids,
          ask_id: ASK_ID,
          kind: 'run_approval',
          context: {
            workflow_id: WORKFLOW_ID,
            workflow_name: 'Unsaved Workflow',
          },
          prompt: 'Run workflow “Unsaved Workflow”?',
          options: [
            { id: 'run', label: 'Run' },
            { id: 'cancel', label: 'Cancel' },
          ],
          min_selections: 1,
          max_selections: 1,
          allow_other: false,
        },
      })
      await expect(
        harness.panel.getByText(enMessages.agent.runApproval.leadBound),
      ).toBeVisible()
      await harness.panel
        .getByRole('button', {
          name: enMessages.agent.runApproval.run,
          exact: true,
        })
        .click()
      await expect.poll(() => answers.length).toBe(1)
      expect(answers[0]).toEqual({
        method: 'POST',
        path: ANSWER_PATH,
        selected: ['run'],
      })

      harness.hostSocket.send({
        type: 'agent_ask_resolved',
        data: { ...ids, ask_id: ASK_ID, status: 'answered', selected: ['run'] },
      })
      harness.hostSocket.send(runToolCallFrame('running'))
      await execution.enqueueServerRun(JOB_ID)
      await execution.startJob(JOB_ID)
      harness.hostSocket.send(runToolCallFrame('success', JOB_ID))
      await settleStoryTurn(harness)

      const queuePanel = new QueuePanel(page)
      await queuePanel.open()
      await expect(queuePanel.jobRow(JOB_ID)).toBeVisible()
      expect(
        execution.submittedPrompts(),
        'the agent submitted the job server-side; the browser never POSTed /api/prompt',
      ).toHaveLength(0)

      await test.step("complete onto the source node: the target's video inputs would render the image as <video>", () =>
        execution.completeJob(JOB_ID, {
          nodeId: String(SOURCE_NODE_ID),
          filename: OUTPUT_FILENAME,
        }))

      await nextFrame(page)
      const nodeImage = harness.vueNodes
        .getNodeLocator(String(SOURCE_NODE_ID))
        .getByRole('img', { name: 'View image 1 of 1' })
      await expect(nodeImage).toHaveAttribute(
        'src',
        new RegExp(OUTPUT_FILENAME),
      )
      await expect(nodeImage).toBeVisible()
      await queuePanel.overlay
        .getByRole('button', { name: 'Completed', exact: true })
        .click()
      const historyRow = queuePanel.jobRow(JOB_ID)
      await expect(historyRow).toBeVisible()
      const historyImage = historyRow.getByRole('img')
      await expect(historyImage).toHaveAttribute(
        'src',
        /[?&]filename=agent-golden-path-out\.png/,
      )
      await expect
        .poll(() =>
          historyImage.evaluate(
            (image: HTMLImageElement) =>
              image.complete && image.naturalWidth > 0,
          ),
        )
        .toBe(true)
    })
  },
)
