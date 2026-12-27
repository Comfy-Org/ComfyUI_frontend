import type { WidgetCatalog } from '@comfyorg/comfy-multi-player'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_SEED,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

// FRONT-5168: the Agent promotes an interior widget on a subgraph definition
// the canvas already holds. The follower must declare the input on the live
// definition and wire it, so the person sees and edits the new control, and
// saving and reopening must not duplicate the input, its link or the seed.
// https://linear.app/comfyorg/issue/FRONT-5168

const WORKFLOW_ID = 'f5168163-0000-4000-8000-000000000001'
const MESSAGE_ID = 'f5168163-0000-4000-8000-000000000002'
const THREAD_ID = 'f5168163-0000-4000-8000-000000000003'
const REOPENED_MESSAGE_ID = 'f5168163-0000-4000-8000-000000000004'
const REOPENED_THREAD_ID = 'f5168163-0000-4000-8000-000000000005'

const [definition] = subgraphWorkflow.definitions.subgraphs
const KSAMPLER_ID = 11
const STEPS_INPUT = {
  id: 'f5168163-0000-4000-8000-0000000000aa',
  name: 'steps',
  type: 'INT',
}
const STEPS_LINK_ID = definition.state.lastLinkId + 1
const AGENT_STEPS = 31
const EDITED_STEPS = 12
const PROMOTED_VALUES = [
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_INITIAL_SEED,
  AGENT_STEPS,
]

const catalog: WidgetCatalog = {
  types: {
    AgentClipSource: { widget_order: [] },
    CLIPTextEncode: { widget_order: ['text'] },
    KSampler: {
      widget_order: [
        'seed',
        'control_after_generate',
        'steps',
        'cfg',
        'sampler_name',
        'scheduler',
        'denoise',
      ],
    },
  },
}

interface WorkflowShape {
  nodes: { id: number | string; widgets_values?: unknown }[]
  definitions?: {
    subgraphs?: {
      id: string
      inputs?: { name: string }[]
      links?: { origin_id: number; type: string }[]
    }[]
  }
}

/** Steps declarations, INT boundary links and host values. */
function promotionShape(workflow: WorkflowShape | undefined) {
  const subgraph = workflow?.definitions?.subgraphs?.find(
    ({ id }) => id === definition.id,
  )
  const host = workflow?.nodes.find(
    ({ id }) => String(id) === String(AGENT_SUBGRAPH_HOST_ID),
  )
  return {
    stepsDeclarations:
      subgraph?.inputs?.filter(({ name }) => name === 'steps').length ?? 0,
    declared: subgraph?.inputs?.length ?? 0,
    // The seed and steps links; the sampler's id may be remapped on load.
    intBoundaryLinks:
      subgraph?.links?.filter(
        ({ origin_id, type }) => origin_id === -10 && type === 'INT',
      ).length ?? 0,
    hostValues: host?.widgets_values,
  }
}

function documentShape(host: HostDoc) {
  return promotionShape(host.projection() as unknown as WorkflowShape)
}

function liveShape(page: Page) {
  return page.evaluate(
    ({ hostId, definitionId }) => {
      const app = window.app!
      const subgraph = app.graph.subgraphs.get(definitionId)
      const hostNode = app.graph.nodes.find(
        ({ id }) => String(id) === String(hostId),
      )
      return {
        stepsInputs:
          subgraph?.inputs.filter(({ name }) => name === 'steps').length ?? 0,
        stepsLinks:
          subgraph?.inputs.find(({ name }) => name === 'steps')?.linkIds
            .length ?? 0,
        hostSteps: hostNode?.widgets?.filter(({ name }) => name === 'steps')
          .length,
      }
    },
    { hostId: AGENT_SUBGRAPH_HOST_ID, definitionId: definition.id },
  )
}

const PROMOTION = {
  definitionId: definition.id,
  hostId: AGENT_SUBGRAPH_HOST_ID,
  input: STEPS_INPUT,
  linkId: STEPS_LINK_ID,
  backingNodeId: KSAMPLER_ID,
}

type Arrival = (
  host: HostDoc,
  hostSocket: AgentFollowerHostSocket,
  steps: Locator,
) => Promise<void>

// complete: the declaration and the host values land in one frame.
// incremental: the declaration lands first, the values in a later frame.
const ARRIVALS: Record<'complete' | 'incremental', Arrival> = {
  complete: async (host, hostSocket) => {
    hostSocket.send(
      host.appendPromotedInput({ ...PROMOTION, hostValues: PROMOTED_VALUES }),
    )
  },
  incremental: async (host, hostSocket, steps) => {
    hostSocket.send(host.appendPromotedInput(PROMOTION))
    await expect(steps).toBeVisible()
    hostSocket.send(
      host.replaceOpaqueWidgetValues(AGENT_SUBGRAPH_HOST_ID, PROMOTED_VALUES),
    )
  },
}

async function attach(
  page: Page,
  hostSocket: AgentFollowerHostSocket,
  prompt: string,
  ids: { message: string; thread: string },
) {
  const before = hostSocket.subscribeCount()
  const panel = new AgentPanel(page)
  await panel.open()
  await panel.sendMessage(prompt)
  await expect(panel.userMessageBubbles.last()).toHaveText(prompt)
  await expect(panel.sendingSpinner).toHaveCount(0)
  await expect.poll(() => hostSocket.subscribeCount()).toBeGreaterThan(before)
  hostSocket.send({
    type: 'agent_message_done',
    data: { message_id: ids.message, thread_id: ids.thread },
  })
  await panel.expectTurnSettled()
}

test.describe(
  'FRONT-5168: an input the Agent adds to a live subgraph definition',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5168',
    },
  },
  () => {
    for (const arrival of ['complete', 'incremental'] as const) {
      test(`${arrival}: the new control is editable and survives reopening once`, async ({
        page,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120_000)
        const host = new HostDoc(WORKFLOW_ID, subgraphWorkflow, catalog)
        const hostSocket = new AgentFollowerHostSocket(
          page,
          WORKFLOW_ID,
          host,
          'apply',
        )
        await hostSocket.install()
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, agentFlagEnabled, {
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: MESSAGE_ID,
              thread_id: THREAD_ID,
              workflow_id: WORKFLOW_ID,
            })
          },
        })
        const saved = await mockSavedWorkflowPersistence(page, WORKFLOW_ID)
        await mockAgentSavedWorkflowSidebarFile(page, WORKFLOW_ID, saved)
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        await attach(page, hostSocket, 'Expose the sampler steps', {
          message: MESSAGE_ID,
          thread: THREAD_ID,
        })

        const steps = page.getByRole('spinbutton', {
          name: 'steps',
          exact: true,
        })
        const seed = page.getByRole('spinbutton', {
          name: 'seed',
          exact: true,
        })
        await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
        await expect(steps).toHaveCount(0)

        await test.step('the Agent promotes the sampler steps', async () => {
          await ARRIVALS[arrival](host, hostSocket, steps)
          await expect(steps).toHaveValue(String(AGENT_STEPS))
          await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
        })

        await test.step('the person edits the new control', async () => {
          await steps.fill(String(EDITED_STEPS))
          await steps.blur()
          await nextFrame(page)
          await expect
            .poll(() => documentShape(host).hostValues)
            .toEqual([
              AGENT_SUBGRAPH_INITIAL_TEXT,
              AGENT_SUBGRAPH_INITIAL_SEED,
              EDITED_STEPS,
            ])
        })

        const once = {
          stepsDeclarations: 1,
          declared: definition.inputs.length + 1,
          intBoundaryLinks: 2,
          hostValues: [
            AGENT_SUBGRAPH_INITIAL_TEXT,
            AGENT_SUBGRAPH_INITIAL_SEED,
            EDITED_STEPS,
          ],
        }
        const savedName = `Live definition input ${arrival}`
        const topbar = new Topbar(page)

        await test.step('save keeps one declaration and one link', async () => {
          await topbar.saveWorkflowAs(savedName)
          const content = saved.savedContent()
          expect(content).toBeDefined()
          const file = JSON.parse(content!) as WorkflowShape
          expect(promotionShape(file)).toEqual(once)
          expect(await liveShape(page)).toEqual({
            stepsInputs: 1,
            stepsLinks: 1,
            hostSteps: 1,
          })
        })

        await test.step('reopen and reattach change nothing', async () => {
          const previousGets = saved.servedContentGets()
          await page.reload({ waitUntil: 'domcontentloaded' })
          await expect(topbar.getWorkflowTab(savedName)).toBeVisible({
            timeout: 30_000,
          })
          await topbar.getWorkflowTab(savedName).click()
          await expect
            .poll(saved.servedContentGets)
            .toBeGreaterThan(previousGets)
          await mockAgentTurnApi(page, {
            message_id: REOPENED_MESSAGE_ID,
            thread_id: REOPENED_THREAD_ID,
            workflow_id: WORKFLOW_ID,
          })
          const panel = new AgentPanel(page)
          await panel.open()
          await panel.newChatButton.click()
          await expect(panel.composer).toBeEditable()
          await attach(page, hostSocket, 'Check the reopened workflow', {
            message: REOPENED_MESSAGE_ID,
            thread: REOPENED_THREAD_ID,
          })
          await expect(steps).toHaveValue(String(EDITED_STEPS))
          await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
          expect(documentShape(host)).toEqual(once)
          expect(await liveShape(page)).toEqual({
            stepsInputs: 1,
            stepsLinks: 1,
            hostSteps: 1,
          })
        })

        await test.step('one edit after reattachment updates the host once', async () => {
          const before = hostSocket.humanOpOutcomes().length
          const reopenedSteps = 23
          await steps.fill(String(reopenedSteps))
          await steps.blur()
          await expect
            .poll(() => documentShape(host))
            .toEqual({
              ...once,
              hostValues: [
                AGENT_SUBGRAPH_INITIAL_TEXT,
                AGENT_SUBGRAPH_INITIAL_SEED,
                reopenedSteps,
              ],
            })
          await expect(steps).toHaveValue(String(reopenedSteps))
          await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
          expect(hostSocket.humanOpOutcomes()).toHaveLength(before + 1)
        })
      })
    }
  },
)
