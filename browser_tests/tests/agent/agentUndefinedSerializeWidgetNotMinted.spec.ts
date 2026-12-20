import { expect } from '@playwright/test'

import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import { AgentNonValueWidgetRig } from '@e2e/fixtures/agentNonValueWidgetRig'
import { agentTest as test } from '@e2e/fixtures/agentPanelFixture'

const NODE_TYPE = 'KSampler'
const NODE_ID = 711
const WORKFLOW_ID = 'e7a4c6d2-0000-4000-8000-000000000080'
const MESSAGE_ID = 'e7a4c6d2-0000-4000-8000-000000000081'
const THREAD_ID = 'e7a4c6d2-0000-4000-8000-000000000082'

const PREVIEW_WIDGET = '$$node-text-preview'
const SEED_VALUE = 777777
const EDITED_SEED_VALUE = 888888
const FIRST_PROGRESS_TEXT = 'Status: Running\nTime elapsed: 2s'
const LATER_PROGRESS_TEXT = 'Status: Running\nTime elapsed: 7s'
const STEPS_VALUE = 20

const nodeDef: ComfyNodeDef = {
  name: NODE_TYPE,
  display_name: 'KSampler',
  description: '',
  category: 'sampling',
  python_module: 'nodes',
  output_node: false,
  input: {
    required: {
      seed: ['INT', { default: 0, min: 0, max: 2147483647 }],
      steps: ['INT', { default: STEPS_VALUE, min: 1, max: 10000 }],
    },
  },
  output: ['LATENT'],
  output_is_list: [false],
  output_name: ['LATENT'],
}

const catalogWithOnlyValueWidgets: WidgetCatalog = {
  types: { [NODE_TYPE]: { widget_order: ['seed', 'steps'] } },
}

const seed: WorkflowJSON = {
  nodes: [
    {
      id: NODE_ID,
      type: NODE_TYPE,
      pos: [0, 0],
      size: [270, 140],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
      properties: {},
      widgets_values: [SEED_VALUE, STEPS_VALUE],
    },
  ],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

const rigConfig = {
  catalog: catalogWithOnlyValueWidgets,
  messageId: MESSAGE_ID,
  nodeDefs: { [NODE_TYPE]: nodeDef },
  samplerNodeId: NODE_ID,
  seed,
  threadId: THREAD_ID,
  visibleNodeId: NODE_ID,
  workflowId: WORKFLOW_ID,
}

test.describe(
  'Agent CRDT: a widget whose live serialize flag is undefined is never minted outbound',
  { tag: ['@cloud', '@agent', '@vue-nodes', '@widget'] },
  () => {
    test('an ephemeral widget that leaves serialize undefined mints nothing and never tells the user an edit was rejected', async ({
      page,
      toast,
    }) => {
      test.setTimeout(60_000)
      const rig = await AgentNonValueWidgetRig.boot(page, rigConfig)
      const { host, hostSocket } = rig

      await test.step('create the ephemeral widget with its serialize flag intact', async () => {
        await rig.streamProgressText(NODE_ID, FIRST_PROGRESS_TEXT)
        await expect
          .poll(() => rig.widgetValue(NODE_ID, PREVIEW_WIDGET))
          .toBe(FIRST_PROGRESS_TEXT)
      })

      await test.step('leave the live flag present but undefined while the store keeps its registered serialize: false', async () => {
        await rig.clearLiveSerializeFlag(NODE_ID, PREVIEW_WIDGET)
      })

      await test.step('stream another tick through the widget', async () => {
        await rig.streamProgressText(NODE_ID, LATER_PROGRESS_TEXT)

        await expect
          .poll(() => rig.widgetValue(NODE_ID, PREVIEW_WIDGET), {
            message:
              'the widget really was written, so the test exercises the command site',
          })
          .toBe(LATER_PROGRESS_TEXT)
      })

      await test.step('commit a hand edit as the settlement barrier', async () => {
        await rig.editSeed(EDITED_SEED_VALUE)
      })

      await test.step('only the hand edit reached the applier', async () => {
        await expect
          .poll(() => hostSocket.humanOpOutcomes().map((o) => o.outcome))
          .toEqual(['applied'])
      })

      await test.step('the document carries the hand edit and no preview text', async () => {
        expect(
          host.projection().nodes.find((node) => node.id === NODE_ID)
            ?.widgets_values,
        ).toEqual([EDITED_SEED_VALUE, STEPS_VALUE])
      })

      await test.step('no rejection toast, hand edit still on screen', async () => {
        const rejectionToast = toast.toastErrors.filter({
          hasText: 'Widget edit was rejected and was not saved',
        })
        await expect(rejectionToast).toHaveCount(0)
        await expect(rig.seedField()).toHaveValue(String(EDITED_SEED_VALUE))
      })
    })
  },
)
