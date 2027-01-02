import type { WidgetCatalog } from '@comfyorg/comfy-multi-player'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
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
import { removeSubgraphInput } from '@e2e/fixtures/utils/subgraphHostInputs'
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
const CFG_INPUT = {
  id: 'f5168163-0000-4000-8000-0000000000ab',
  name: 'cfg',
  type: 'FLOAT',
}
const AGENT_CFG = 6.5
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

const EDITED_VALUES = [
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_INITIAL_SEED,
  EDITED_STEPS,
]

interface AfterEdit {
  deliver: (
    host: HostDoc,
    hostSocket: AgentFollowerHostSocket,
    promotion: HostFrame,
    page: Page,
  ) => Promise<void>
  hostValues: unknown[]
  cfgControls: number
}

// duplicate: the steps promotion arrives again, at its own seq and re-sequenced.
// second promotion: the Agent genuinely promotes cfg as well.
const AFTER_EDIT: Record<'duplicate' | 'second promotion', AfterEdit> = {
  duplicate: {
    deliver: async (host, hostSocket, promotion, page) => {
      hostSocket.send(promotion)
      hostSocket.send(host.redeliver(promotion))
      await hostSocket.waitForDelivery()
      await nextFrame(page)
    },
    hostValues: EDITED_VALUES,
    cfgControls: 0,
  },
  'second promotion': {
    deliver: async (host, hostSocket, _promotion, page) => {
      hostSocket.send(
        host.appendPromotedInput({
          ...PROMOTION,
          input: CFG_INPUT,
          linkId: STEPS_LINK_ID + 1,
          hostValues: [...EDITED_VALUES, AGENT_CFG],
        }),
      )
      await expect
        .poll(async () =>
          Number(
            await page
              .getByRole('spinbutton', { name: 'cfg', exact: true })
              .inputValue(),
          ),
        )
        .toBe(AGENT_CFG)
    },
    hostValues: [...EDITED_VALUES, AGENT_CFG],
    cfgControls: 1,
  },
}

async function finishDelivery(
  later: string,
  after: AfterEdit,
  host: HostDoc,
  hostSocket: AgentFollowerHostSocket,
  steps: Locator,
  cfg: Locator,
) {
  const moved = later === 'duplicate'
  const base = EDITED_VALUES.slice(0, -1)
  const restored = 27
  if (moved) {
    hostSocket.send(host.removeTrailingPromotion(PROMOTION))
    await expect(steps).toHaveCount(0)
    hostSocket.send(
      host.appendPromotedInput({
        ...PROMOTION,
        input: CFG_INPUT,
        linkId: STEPS_LINK_ID + 1,
        hostValues: [...base, AGENT_CFG],
      }),
    )
    await expect(cfg).toHaveValue(String(AGENT_CFG))
    hostSocket.send(
      host.appendPromotedInput({
        ...PROMOTION,
        linkId: STEPS_LINK_ID + 2,
        hostValues: [...base, AGENT_CFG, restored],
      }),
    )
    await expect(steps).toHaveValue(String(restored))
    await expect(cfg).toHaveValue(String(AGENT_CFG))
  }
  return moved
    ? {
        steps: restored,
        values: [...base, AGENT_CFG, restored],
        names: ['cfg', 'steps'],
      }
    : { steps: EDITED_STEPS, values: after.hostValues, names: ['steps', 'cfg'] }
}

async function verifyReopenedLinks(page: Page, names: string[]) {
  const exported = await page.evaluate(
    (id) =>
      window
        .app!.graph.serialize()
        .definitions?.subgraphs?.find((s) => s.id === id),
    definition.id,
  )
  expect(
    exported?.inputs?.slice(definition.inputs.length).map((i) => i.name),
  ).toEqual(names)
  const boundary = exported?.links?.filter(
    (l) => l.origin_id === -10 && l.origin_slot >= definition.inputs.length,
  )
  expect(boundary).toHaveLength(names.length)
  for (const link of boundary ?? []) {
    const input = exported?.inputs?.[link.origin_slot]
    expect(exported?.nodes?.find((n) => n.id === link.target_id)?.type).toBe(
      'KSampler',
    )
    expect(input?.linkIds).toEqual([link.id])
    expect(
      exported?.nodes?.find((n) => n.id === link.target_id)?.inputs?.[
        link.target_slot
      ]?.name,
    ).toBe(input?.name)
  }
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

type SavedWorkflow = Awaited<ReturnType<typeof mockSavedWorkflowPersistence>>

/** Reloads, reopens the saved tab and binds a new Agent turn to it. */
async function reopenAndReattach(
  page: Page,
  hostSocket: AgentFollowerHostSocket,
  saved: SavedWorkflow,
  savedName: string,
) {
  const topbar = new Topbar(page)
  const previousGets = saved.servedContentGets()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(topbar.getWorkflowTab(savedName)).toBeVisible({
    timeout: 30_000,
  })
  await topbar.getWorkflowTab(savedName).click()
  await expect.poll(saved.servedContentGets).toBeGreaterThan(previousGets)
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
}

/** Loads the seed workflow and binds the Agent follower to it. */
async function bootLiveDefinition(
  page: Page,
  agentFlagEnabled: boolean,
  host = new HostDoc(WORKFLOW_ID, subgraphWorkflow, catalog),
) {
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
  return { page, host, hostSocket, saved }
}

function liveDefinition(page: Page) {
  return page.evaluate((definitionId) => {
    const subgraph = window.app!.graph.subgraphs.get(definitionId)
    return {
      name: subgraph?.name,
      inputs: subgraph?.inputs.map(({ name }) => name),
      samplers: subgraph?.nodes.filter(({ type }) => type === 'KSampler')
        .length,
      stepsLinks:
        subgraph?.inputs.find(({ name }) => name === 'steps')?.linkIds.length ??
        0,
    }
  }, definition.id)
}

type LiveTab = Awaited<ReturnType<typeof bootLiveDefinition>>

const control = (canvas: Page, name: string) =>
  canvas.getByRole('spinbutton', { name, exact: true })

async function verifyAndReopen(tab: LiveTab, index: number) {
  const verify = async () => {
    for (const [name, value] of Object.entries({
      seed: AGENT_SUBGRAPH_INITIAL_SEED,
      steps: AGENT_STEPS,
      cfg: AGENT_CFG,
    })) {
      const input = control(tab.page, name)
      await expect(input).toHaveCount(1)
      await expect(input).toBeVisible()
      await expect(input).toBeEditable()
      await expect(input).toHaveValue(String(value))
    }
    await verifyReopenedLinks(tab.page, ['steps', 'cfg'])
  }
  await verify()
  const name = 'Delayed promotion ' + index
  await new Topbar(tab.page).saveWorkflowAs(name)
  await reopenAndReattach(tab.page, tab.hostSocket, tab.saved, name)
  await verify()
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
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126
    test('a delayed replay keeps the late cfg input wired once on both reopened canvases', async ({
      browser,
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180_000)
      const peer = await browser.newContext()
      try {
        const first = await bootLiveDefinition(page, agentFlagEnabled)
        const second = await bootLiveDefinition(
          await peer.newPage(),
          agentFlagEnabled,
          first.host,
        )

        const steps = first.host.appendPromotedInput({
          ...PROMOTION,
          hostValues: PROMOTED_VALUES,
        })
        const showSteps = async (tab: LiveTab) => {
          tab.hostSocket.send(steps)
          await expect(control(tab.page, 'steps')).toHaveValue(
            String(AGENT_STEPS),
          )
          await expect(control(tab.page, 'cfg')).toHaveCount(0)
        }
        await showSteps(first)
        await showSteps(second)
        const cfg = first.host.appendPromotedInput({
          ...PROMOTION,
          input: CFG_INPUT,
          linkId: STEPS_LINK_ID + 1,
          hostValues: [...PROMOTED_VALUES, AGENT_CFG],
        })
        first.hostSocket.send(cfg)
        await expect(control(page, 'cfg')).toHaveValue(String(AGENT_CFG))
        await expect(control(second.page, 'cfg')).toHaveCount(0)
        second.hostSocket.send(cfg)
        await expect(control(second.page, 'cfg')).toHaveValue(String(AGENT_CFG))
        const replay = first.host.redeliver(steps)
        const repeatedCfg = first.host.redeliver(cfg)
        // A later rename proves each follower has processed the ordered replay.
        const name = 'Replayed sampler'
        const renamed = first.host.setDefinitionField(
          definition.id,
          'name',
          name,
        )
        const replayOn = async (tab: LiveTab) => {
          tab.hostSocket.send(replay)
          tab.hostSocket.send(repeatedCfg)
          tab.hostSocket.send(renamed)
          await expect
            .poll(async () => (await liveDefinition(tab.page)).name)
            .toBe(name)
          await nextFrame(tab.page)
        }
        await replayOn(first)
        await replayOn(second)
        await verifyAndReopen(first, 1)
        await verifyAndReopen(second, 2)
      } finally {
        await peer.close()
      }
    })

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
          await reopenAndReattach(page, hostSocket, saved, savedName)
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

    // A promotion delivered again after the person edits the control must
    // not restore the Agent's value or add a second control; a genuine second
    // promotion adds its own control and keeps the edit.
    for (const [later, after] of Object.entries(AFTER_EDIT)) {
      test(`${later} after an edit preserves widget identity across reopening`, async ({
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
        const cfg = page.getByRole('spinbutton', { name: 'cfg', exact: true })

        const promotion = host.appendPromotedInput({
          ...PROMOTION,
          hostValues: PROMOTED_VALUES,
        })
        hostSocket.send(promotion)
        await expect(steps).toHaveValue(String(AGENT_STEPS))

        await steps.fill(String(EDITED_STEPS))
        await steps.blur()
        await expect
          .poll(() => documentShape(host).hostValues)
          .toEqual(EDITED_VALUES)

        await test.step(`the ${later} arrives before reconnecting`, async () => {
          await after.deliver(host, hostSocket, promotion, page)
          await expect(cfg).toHaveCount(after.cfgControls)
          await expect(steps).toHaveCount(1)
          await expect(steps).toHaveValue(String(EDITED_STEPS))
          await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
          expect(documentShape(host).hostValues).toEqual(after.hostValues)
        })

        // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126
        const final = await finishDelivery(
          later,
          after,
          host,
          hostSocket,
          steps,
          cfg,
        )
        const once = {
          stepsDeclarations: 1,
          declared: definition.inputs.length + 2,
          intBoundaryLinks: 2,
          hostValues: final.values,
        }
        const savedName = `Live definition ${later}`
        await new Topbar(page).saveWorkflowAs(savedName)
        const content = saved.savedContent()
        expect(content).toBeDefined()
        expect(promotionShape(JSON.parse(content!) as WorkflowShape)).toEqual(
          once,
        )

        await reopenAndReattach(page, hostSocket, saved, savedName)
        await expect(steps).toHaveCount(1)
        await expect(steps).toHaveValue(String(final.steps))
        await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
        await expect(cfg).toHaveValue(String(AGENT_CFG))
        await verifyReopenedLinks(page, final.names)
        expect(documentShape(host)).toEqual(once)
        expect(await liveShape(page)).toEqual({
          stepsInputs: 1,
          stepsLinks: 1,
          hostSteps: 1,
        })
      })
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126#discussion_r5065927757
    test('a trailing control the person removed stays removed when the Agent renames the definition', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const { host, hostSocket } = await bootLiveDefinition(
        page,
        agentFlagEnabled,
      )
      const seed = page.getByRole('spinbutton', { name: 'seed', exact: true })
      await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))

      await removeSubgraphInput(page, AGENT_SUBGRAPH_HOST_ID, 'seed')
      await expect(seed).toHaveCount(0)

      const renamed = 'Lighthouse sampler'
      hostSocket.send(host.setDefinitionField(definition.id, 'name', renamed))
      await expect
        .poll(async () => (await liveDefinition(page)).name)
        .toBe(renamed)
      await nextFrame(page)
      await expect(seed).toHaveCount(0)
      expect((await liveDefinition(page)).inputs).not.toContain('seed')
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126#discussion_r5065927761
    test('a control on a node the Agent adds in the same frame is promoted once', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const { host, hostSocket } = await bootLiveDefinition(
        page,
        agentFlagEnabled,
      )
      const steps = page.getByRole('spinbutton', { name: 'steps', exact: true })
      const seed = page.getByRole('spinbutton', { name: 'seed', exact: true })
      await expect(steps).toHaveCount(0)
      const projectionFailures: string[] = []
      page.on('console', (message) => {
        if (/agent_graph_host_widgets_mismatch/.test(message.text()))
          projectionFailures.push(message.text())
      })

      hostSocket.send(
        host.addAndPromoteInterior({
          definitionId: definition.id,
          hostId: AGENT_SUBGRAPH_HOST_ID,
          input: STEPS_INPUT,
          linkId: STEPS_LINK_ID,
          node: {
            id: KSAMPLER_ID + 1,
            type: 'KSampler',
            pos: [1000, 570],
            inputs: [
              { name: 'model', type: 'MODEL' },
              { name: 'positive', type: 'CONDITIONING' },
              { name: 'negative', type: 'CONDITIONING' },
              { name: 'latent_image', type: 'LATENT' },
              { name: 'seed', type: 'INT', widget: { name: 'seed' } },
              { name: 'steps', type: 'INT', widget: { name: 'steps' } },
            ],
            widgets_values: [0, 'randomize', 20, 8, 'euler', 'simple', 1],
          },
          hostValues: PROMOTED_VALUES,
        }),
      )

      await expect(steps).toHaveValue(String(AGENT_STEPS))
      await expect(seed).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
      expect(await liveDefinition(page)).toMatchObject({
        samplers: 2,
        stepsLinks: 1,
      })
      expect(projectionFailures).toEqual([])
    })
  },
)
