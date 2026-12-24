import template from '@e2e/assets/subgraphs/agent-shared-seed.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_WORKFLOW_ID as workflowId,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { AgentExecutionHelper } from '@e2e/fixtures/helpers/AgentExecutionHelper'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import messages from '@/locales/en/main.json' with { type: 'json' }

const rejection = 'Widget edit was rejected and was not saved'

const details = {
  annotation: {
    type: 'source',
    description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25694',
  },
  tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'],
}
type OpenSharedSeedOptions = {
  page: Page
  agentFlagEnabled: boolean
  scenario?: 'shared' | 'muted' | 'independent' | 'before'
}

async function openSharedSeed({
  page,
  agentFlagEnabled,
  scenario = 'shared',
}: OpenSharedSeedOptions) {
  const workflow = structuredClone(template)
  if (scenario === 'muted') {
    workflow.nodes[1].mode = 2
  } else if (scenario !== 'shared' && scenario !== 'before') {
    workflow.nodes.pop()
  }
  if (scenario === 'independent') {
    const { nodes } = workflow.definitions.subgraphs[0]
    nodes.push({
      ...structuredClone(nodes[0]),
      id: 8,
      pos: [990, 570],
      widgets_values: [20, 'increment'],
    })
  }
  test.setTimeout(60000)
  const host = new HostDoc(workflowId, workflow, {
    types: {
      KSampler: { widget_order: ['seed', 'control_after_generate'] },
    },
  })
  const socket = new AgentFollowerHostSocket(page, workflowId, host)
  await socket.install()
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: {
      'Comfy.VueNodes.Enabled': true,
      ...(scenario === 'before' && { 'Comfy.WidgetControlMode': 'before' }),
    },
    objectInfo: {
      KSampler: {
        ...agentSubgraphNodeDefs.KSampler,
        output_node: true,
        output: [],
        output_name: [],
        output_is_list: [],
        input: {
          required: {
            seed: [
              'INT',
              {
                default: 0,
                min: 0,
                max: 1000,
                control_after_generate: true,
              },
            ],
          },
        },
      },
    },
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '25187000-0000-4000-8000-000000000002',
        thread_id: '25187000-0000-4000-8000-000000000003',
        workflow_id: workflowId,
      })
      await mockWorkflowPersistence(page, workflowId)
    },
  })
  const execution = new AgentExecutionHelper(page, socket)
  await execution.install()
  await loadSeedIntoActiveTab(page, workflow)
  const panel = new AgentPanel(page)
  await panel.open()
  await panel.sendMessage('Inspect this workflow')
  await socket.waitForSubscribe()
  const nodes = new VueNodeHelpers(page)
  await expect(
    nodes.getNodeLocator(workflow.nodes.length === 2 ? '13' : '12'),
  ).toBeVisible()
  await nodes.enterSubgraph('12')
  const seeds = page.getByRole('spinbutton', { name: 'seed', exact: true })
  const seed = seeds.first()
  await expect(seed).toHaveValue('5')

  return { seeds, seed, execution, host, socket }
}

async function expectSavedSeedUnchanged(
  page: Page,
  host: HostDoc,
  socket: AgentFollowerHostSocket,
) {
  await socket.waitForDelivery()
  await nextFrame(page)
  expect(
    socket.heldClientOps().filter(({ op }) => op === 'set_widget'),
  ).toEqual([])
  expect(host.projection()).toMatchObject({
    definitions: {
      subgraphs: [{ nodes: [{ id: 7, widgets_values: [5, 'increment'] }] }],
    },
  })
}

for (const { scenario, initial, first, second, checkSharedSave } of [
  {
    scenario: 'shared',
    initial: [5],
    checkSharedSave: expectSavedSeedUnchanged,
    first: [6],
    second: [7],
  },
  {
    scenario: 'muted',
    initial: [5],
    checkSharedSave: expectSavedSeedUnchanged,
    first: [6],
    second: [7],
  },
  {
    scenario: 'independent',
    initial: [5, 20],
    checkSharedSave: undefined,
    first: [6, 21],
    second: [7, 22],
  },
  {
    scenario: 'before',
    initial: [5],
    checkSharedSave: expectSavedSeedUnchanged,
    first: [5],
    second: [6],
  },
] as const) {
  test(
    `Queue advances each seed once per Run (${scenario})`,
    {
      ...details,
      annotation: [
        details.annotation,
        {
          type: 'issue',
          description: 'https://linear.app/comfyorg/issue/FRONT-5355',
        },
      ],
    },
    async ({ page, agentFlagEnabled, toast }) => {
      const { seeds, execution, host, socket } = await openSharedSeed({
        page,
        agentFlagEnabled,
        scenario,
      })
      const warning = toast.withText(rejection)
      await expect(warning).toHaveCount(0)
      const warned = warning.waitFor({ state: 'visible', timeout: 0 }).then(
        () => true,
        () => true,
      )
      async function expectSeeds(values: readonly number[]) {
        await expect(seeds).toHaveCount(values.length)
        await Promise.all(
          values.map((value, index) =>
            expect(seeds.nth(index)).toHaveValue(String(value)),
          ),
        )
      }
      await expectSeeds(initial)
      async function runAndCheck(run: number, expected: readonly number[]) {
        const submission = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/prompt') &&
            response.request().method() === 'POST',
        )
        await page
          .getByRole('button', { name: messages.menu.run, exact: true })
          .click()

        await (await submission).finished()
        await nextFrame(page)
        const jobId = execution.lastSubmittedJobId()
        await execution.startJob(jobId)
        await execution.completeJob(jobId, {
          nodeId: '12:7',
          filename: `seed-${run}.png`,
        })
        await expect(
          page.locator(`img[src*="/api/view"][src*="seed-${run}.png"]`),
        ).toBeVisible()
        await expectSeeds(expected)
        expect(
          await Promise.race([warned, warning.isVisible()]),
          rejection,
        ).toBe(false)

        await checkSharedSave?.(page, host, socket)
      }

      await test.step('First Run', () => runAndCheck(1, first))

      await test.step('Second Run', () => runAndCheck(2, second))
    },
  )
}

test(
  'Typing a shared seed warns and leaves the saved seed unchanged',
  details,
  async ({ page, agentFlagEnabled, toast }) => {
    const { seed, host, socket } = await openSharedSeed({
      page,
      agentFlagEnabled,
    })
    const warning = toast.withText(rejection)
    await expect(warning).toHaveCount(0)
    await seed.fill('42')
    await seed.blur()
    await expect(warning).toBeVisible()
    await expectSavedSeedUnchanged(page, host, socket)
  },
)
