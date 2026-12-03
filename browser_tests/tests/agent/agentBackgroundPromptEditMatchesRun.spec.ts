import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

// Control for https://github.com/Comfy-Org/cloud/issues/21455#issuecomment-7393743860:
// a Cloud report of the canvas showing an older prompt than the one a run
// used. This separates "the graph is off screen" from "the graph is on screen
// with a stale widget value": the visible prompt text and the prompt the
// browser submits must agree before and after a tab switch.
const PROMPT_NODE_ID = '6'
const SEED_PROMPT = 'a photo of a pier'
const AGENT_PROMPT = 'a watercolor of a lighthouse at dusk'

interface SubmittedPrompt {
  prompt: Record<string, { inputs: Record<string, unknown> }>
}

async function queueFromBrowser(
  page: Page,
  submitted: SubmittedPrompt[]
): Promise<string> {
  const before = submitted.length
  await page.evaluate(() => window.app!.queuePrompt(0))
  await expect.poll(() => submitted.length).toBe(before + 1)
  return String(submitted[before].prompt[PROMPT_NODE_ID]?.inputs.text)
}

test.describe(
  'Agent prompt edit on a background tab',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: 'agent-rec-set-widget-existing' })

    test(
      'shows and submits the prompt the agent set after the user returns',
      {
        annotation: {
          type: 'issue',
          description:
            'https://github.com/Comfy-Org/cloud/issues/21455#issuecomment-7393743860'
        }
      },
      async ({ agentConversation, page }) => {
        test.setTimeout(90_000)
        const topbar = new Topbar(page)
        const submitted: SubmittedPrompt[] = []
        await page.route('**/api/prompt', (route) => {
          if (route.request().method() !== 'POST') return route.fallback()
          submitted.push(route.request().postDataJSON() as SubmittedPrompt)
          return route.fulfill(
            jsonRoute({
              prompt_id: `run-${submitted.length}`,
              number: submitted.length,
              node_errors: {}
            })
          )
        })
        const promptText = agentConversation.vueNodes
          .getNodeLocator(PROMPT_NODE_ID)
          .getByLabel('text', { exact: true })

        await test.step('agent edits the workflow on the bound tab', () =>
          agentConversation.runTurns())

        await test.step('control: visible prompt and submitted prompt agree', async () => {
          await expect(promptText).toHaveValue(SEED_PROMPT)
          expect(await queueFromBrowser(page, submitted)).toBe(SEED_PROMPT)
        })

        await test.step('user opens another tab', async () => {
          await topbar.newWorkflowButton.click()
          await expect(topbar.tabs).toHaveCount(2)
          await expect(
            topbar.getTab(1).and(topbar.getActiveTab())
          ).toBeVisible()
        })

        await test.step('agent changes the prompt while that tab is shown', () =>
          agentConversation.applyOpsOnHostUnsent([
            {
              op: 'set_widget',
              node_id: Number(PROMPT_NODE_ID),
              widget: 'text',
              old: SEED_PROMPT,
              value: AGENT_PROMPT
            }
          ]))

        await test.step('after returning, the canvas shows the new prompt and a run submits it', async () => {
          await topbar.getTab(0).click()
          await expect(
            topbar.getTab(0).and(topbar.getActiveTab())
          ).toBeVisible()
          await expect
            .poll(() =>
              agentConversation.hostWidgetValue(PROMPT_NODE_ID, 'text')
            )
            .toBe(AGENT_PROMPT)
          await expect(promptText).toHaveValue(AGENT_PROMPT)
          expect(await queueFromBrowser(page, submitted)).toBe(AGENT_PROMPT)
        })
      }
    )
  }
)
