import { expect, mergeTests } from '@playwright/test'

import { agentConversationTest } from '@e2e/fixtures/agentConversationFixture'

import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'

const test = mergeTests(agentConversationTest, hostTelemetryFixture)

test.describe(
  'A pending canvas edit across two bound workflows',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      humanOpsHost: 'apply',
      telemetryEnabled: true,
    })

    test(
      'delivers a queued edit to its original document after switching workflows',
      {
        annotation: {
          type: 'issue',
          description: 'https://linear.app/comfyorg/issue/PM-2451',
        },
      },
      async ({ agentConversation, hostErrorReports }, testInfo) => {
        test.setTimeout(90_000)
        await agentConversation.runTurns()

        const prompt = agentConversation.vueNodes
          .getNodeLocator('6')
          .getByLabel('text', { exact: true })
        const originalValue = await prompt.inputValue()
        agentConversation.leaveNextHumanBatchUnanswered()
        await prompt.press('End')
        await prompt.press('!')
        await expect
          .poll(() => agentConversation.humanOpFrames().length)
          .toBe(1)

        const noteId = await agentConversation.addNoteThroughSearchBox({
          x: 400,
          y: 400,
        })
        const note = agentConversation.vueNodes.getNodeLocator(noteId)
        await expect(note).toBeVisible()

        const originalId = agentConversation.conversation.workflow.id
        await agentConversation.activateEmptyWorkflow(
          '2d1c4f58-9b3a-4a71-8f0d-6c5e1b2a7d94',
          'Second workflow',
        )
        await expect(note).toBeHidden()
        await agentConversation.activateRecordedWorkflowBeforeSubscribeAck()
        await expect(note).toBeVisible()
        expect(agentConversation.humanOps()).not.toContain(`add_node:${noteId}`)

        const returnNoteId = await agentConversation.addNoteThroughSearchBox({
          x: 640,
          y: 260,
        })
        const returnNote =
          agentConversation.vueNodes.getNodeLocator(returnNoteId)
        await expect(returnNote).toBeVisible()
        expect(agentConversation.humanOps()).not.toContain(
          `add_node:${returnNoteId}`,
        )
        agentConversation.resumeWorkflowSubscribe(originalId)

        await agentConversation.waitForPendingFrames(
          '9',
          'filename_prefix',
          'original document catch-up landed',
        )
        const reportTags = hostErrorReports
          .map(({ properties }) => properties)
          .filter(
            ({ error_type }) =>
              error_type === 'failure_syncing_agent_edit_undeliverable',
          )
        await testInfo.attach('retarget-report-tags', {
          body: JSON.stringify(reportTags, null, 2),
          contentType: 'application/json',
        })
        await expect(note).toBeVisible()
        await expect(prompt).toHaveValue(originalValue + '!')
        await expect
          .poll(() => agentConversation.hostNodeIds(), { timeout: 25_000 })
          .toContain(noteId)
        await expect(returnNote).toBeVisible()
        await expect
          .poll(() => agentConversation.hostNodeIds(), { timeout: 25_000 })
          .toContain(returnNoteId)
        expect(
          agentConversation
            .humanOpFrames()
            .filter(({ ops }) => ops.includes(`add_node:${returnNoteId}`))
            .map(({ workflowId }) => workflowId),
        ).toEqual([originalId])
      },
    )

    test(
      'does not leave an unsent edit on the canvas when its workflow is acknowledged after a return',
      {
        annotation: {
          type: 'issue',
          description: 'https://linear.app/comfyorg/issue/PM-2451',
        },
      },
      async ({ agentConversation }) => {
        test.setTimeout(90_000)
        await agentConversation.runTurns()

        const secondId = '7e3a9c21-4b5d-4f60-9a8e-2c1d3b4a5f67'
        await agentConversation.activateEmptyWorkflowBeforeSubscribeAck(
          secondId,
          'Second workflow',
        )
        const noteId = await agentConversation.addNoteThroughSearchBox({
          x: 400,
          y: 400,
        })
        const note = agentConversation.vueNodes.getNodeLocator(noteId)
        await expect(note).toBeVisible()

        await agentConversation.activateRecordedWorkflowBeforeSubscribeAck()
        agentConversation.resumeWorkflowSubscribe(
          agentConversation.conversation.workflow.id,
        )
        await expect(note).toBeHidden()

        await agentConversation.activateWorkflowBeforeSubscribeAck(
          secondId,
          'Second workflow',
        )
        await expect(note).toBeVisible()
        expect(agentConversation.humanOps()).not.toContain(`add_node:${noteId}`)
        agentConversation.resumeWorkflowSubscribe(secondId)

        await expect(note).toBeHidden()
        const laterNoteId = await agentConversation.addNoteThroughSearchBox({
          x: 640,
          y: 260,
        })
        await expect
          .poll(() => agentConversation.humanOps())
          .toContain(`add_node:${laterNoteId}`)
        expect(agentConversation.humanOps()).not.toContain(`add_node:${noteId}`)
      },
    )
  },
)
