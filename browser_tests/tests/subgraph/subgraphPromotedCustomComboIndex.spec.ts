import type { Request } from '@playwright/test'
import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import type { PromptResponse } from '@comfyorg/api-client/types'

const WORKFLOW = 'subgraphs/subgraph-custom-combo-promoted-choice'
const SUBGRAPH_NODE_TITLE = 'Custom Combo Subgraph'
const SUBGRAPH_HOST_NODE_ID = '5'
const INTERIOR_COMBO_NODE_ID = '1'

test.describe(
  'Custom Combo widget promotion (FE-1456)',
  { tag: ['@subgraph', '@widget', '@vue-nodes'] },
  () => {
    test('serializes INDEX from the promoted choice widget into the queued prompt', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(WORKFLOW)

      await comfyPage.vueNodes.selectComboOption(
        SUBGRAPH_NODE_TITLE,
        'choice',
        'four',
      )

      let queuedRequest: Request | undefined
      await comfyPage.page.route('**/api/prompt', async (route) => {
        queuedRequest = route.request()
        const promptResponse: PromptResponse = {
          prompt_id: '1',
          node_errors: {},
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(promptResponse),
        })
      })

      await comfyPage.command.executeCommand('Comfy.QueuePrompt')
      await expect.poll(() => queuedRequest !== undefined).toBe(true)

      const promptInputs =
        queuedRequest!.postDataJSON().prompt[
          `${SUBGRAPH_HOST_NODE_ID}:${INTERIOR_COMBO_NODE_ID}`
        ].inputs

      expect(
        promptInputs.index,
        '"four" is index 3 of ["one", "two", "three", "four"]',
      ).toBe(3)
    })
  },
)
