import { expect } from '@playwright/test'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'

const CASE = 'agent-l4-zimage-string-node-prompt'
const TEXT_NODE_ID = '3876406316923056'
const TEXT_WIDGET = 'value'
const AGENT_VALUE = 'a red bicycle on a pier at dusk'
const BARRIER_NODE_ID = '9'
const BARRIER_WIDGET = 'filename_prefix'

test.describe(
  'Agent-created multiline text node accepts typing after the turn ends (PM-1673)',
  { tag: ['@cloud', '@agent', '@widget', '@vue-nodes'] },
  () => {
    test.describe('keystrokes reach the document', () => {
      test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

      test('a keystroke after the turn still round-trips through the CRDT host', async ({
        agentConversation,
      }) => {
        test.setTimeout(90_000)
        await agentConversation.runTurns()

        const field = agentConversation.vueNodes
          .getNodeLocator(TEXT_NODE_ID)
          .getByLabel(TEXT_WIDGET, { exact: true })
        await expect(field).toHaveValue(AGENT_VALUE)

        await field.click()

        await test.step('move the caret with Ctrl+End, since End stops at the end of the wrapped visual line', () =>
          field.press('ControlOrMeta+End'))

        await field.press('!')
        const outcomes = await agentConversation.waitForHumanOps(1)

        expect(
          outcomes.filter((outcome) => outcome.outcome === 'rejected'),
        ).toEqual([])
        await expect
          .poll(
            () => agentConversation.hostWidgetValue(TEXT_NODE_ID, TEXT_WIDGET),
            {
              message:
                'the document moved, so the round trip is real; polled because the outcome wait counts every human op, not this widget',
            },
          )
          .toBe(`${AGENT_VALUE}!`)
        await expect(field).toHaveValue(`${AGENT_VALUE}!`)
      })
    })

    test.describe('a keystroke echo that arrives late', () => {
      test.use({ conversationCase: CASE, humanOpsHost: 'hold' })

      test('typing mid-prompt survives the late echo of an earlier keystroke', async ({
        agentConversation,
      }, testInfo) => {
        test.setTimeout(90_000)
        await agentConversation.runTurns()

        const field = agentConversation.vueNodes
          .getNodeLocator(TEXT_NODE_ID)
          .getByLabel(TEXT_WIDGET, { exact: true })
        await expect(field).toHaveValue(AGENT_VALUE)

        const head = 'a red bicycle'
        const tail = AGENT_VALUE.slice(head.length)
        await field.click()
        await field.press('ControlOrMeta+Home')
        for (let step = 0; step < head.length; step++) {
          await field.press('ArrowRight')
        }

        expect(
          agentConversation.heldHumanOpCount(),
          "nothing is held before the first keystroke, so the one held op later can only be X's",
        ).toBe(0)
        await field.press('X')
        await expect(field).toHaveValue(`${head}X${tail}`)
        await field.press('Y')
        await expect(field).toHaveValue(`${head}XY${tail}`)

        await expect.poll(() => agentConversation.heldHumanOpCount()).toBe(1)
        expect(
          agentConversation.releaseHeldHumanOps(),
          "X's op is released while Y's is still queued, so the release is an echo of the older keystroke",
        ).toBe(1)

        expect(
          agentConversation.hostWidgetValue(TEXT_NODE_ID, TEXT_WIDGET),
          'the echo is stale: the host has X but is still a keystroke behind the live field',
        ).toBe(`${head}X${tail}`)

        await agentConversation.waitForPendingFrames(
          BARRIER_NODE_ID,
          BARRIER_WIDGET,
          'released echo applied',
        )

        await field.press('Z')

        const typed = `${head}XYZ${tail}`
        await testInfo.attach('typed-vs-rendered.txt', {
          body: [
            `typed:    ${typed}`,
            `rendered: ${await field.inputValue()}`,
            `echo:     ${head}X${tail}`,
          ].join('\n'),
          contentType: 'text/plain',
        })
        await testInfo.attach('multiline-widget-after-echo.png', {
          body: await agentConversation.vueNodes
            .getNodeLocator(TEXT_NODE_ID)
            .screenshot(),
          contentType: 'image/png',
        })

        await expect(field).toHaveValue(typed)
      })
    })
  },
)
