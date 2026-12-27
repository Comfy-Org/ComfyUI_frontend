// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053765442
import type { WidgetCatalog } from '@comfyorg/comfy-multi-player'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_TWIN_TEXT,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphNodeDefs,
  agentSubgraphTwinPromptsWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { TestIds } from '@e2e/fixtures/selectors'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const OUTPUT_ID = '7c1a4f0e-26a3-4b5e-9f42-000000026043'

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

type Seed = ReturnType<typeof agentSubgraphTwinPromptsWorkflow>

async function openTab(
  newContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  host: HostDoc,
  saved: Seed,
) {
  const context = await newContext()
  const page = await context.newPage()
  const socket: AgentFollowerHostSocket = new AgentFollowerHostSocket(
    page,
    AGENT_SUBGRAPH_WORKFLOW_ID,
    host,
    'hold',
    (frame) => socket.send(frame),
  )
  await socket.install()
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '26043000-0000-4000-8000-000000000001',
        thread_id: '26043000-0000-4000-8000-000000000011',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, saved)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Edit inside the subgraph')
  await socket.waitForSubscribe()
  const nodes = new VueNodeHelpers(page)
  await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
  return { page, socket, close: () => context.close() }
}

async function saveAndCapture(page: Page, name: string): Promise<Seed> {
  const request = page.waitForRequest(
    (r) =>
      r.method() === 'POST' &&
      decodeURIComponent(r.url()).includes('/userdata/workflows/'),
  )
  await new Topbar(page).saveWorkflowAs(name)
  return (await request).postDataJSON() as Seed
}
function fixture(direct: boolean, remaining: number) {
  const w = agentSubgraphTwinPromptsWorkflow()
  const d = w.definitions.subgraphs[0]
  const input = d.inputs[0]
  const first = d.links[0]
  if (direct) {
    d.outputs.push({
      id: OUTPUT_ID,
      name: 'through',
      type: 'STRING',
      linkIds: remaining ? [10] : [],
      pos: [1100, 400],
    } as never)
    first.target_id = -20
    first.target_slot = 0
  } else if (remaining === 2) {
    d.links.push({ ...first, id: 60, target_id: 12 })
    d.state.lastLinkId = 60
  }
  input.linkIds = remaining === 2 ? [10, 60] : remaining ? [10] : []
  if (!remaining) d.links = d.links.filter((l) => l.id !== 10)
  for (const n of d.nodes)
    if (n.type === 'CLIPTextEncode')
      Object.assign(n.inputs[1], {
        link: direct
          ? null
          : n.id === 10 && remaining
            ? 10
            : remaining === 2
              ? 60
              : null,
      })
  return w
}
function check(w: Seed, direct: boolean, count: number) {
  const d = w.definitions.subgraphs[0]
  const links = d.links.filter(
    (l) => l.origin_id === -10 && l.type === 'STRING',
  )
  expect(links).toHaveLength(count)
  const slot = d.inputs.findIndex((i) => i.name === 'text')
  expect(slot).toBeGreaterThanOrEqual(0)
  for (const link of links) {
    expect(link.origin_slot).toBe(slot)
    if (direct) expect(link).toMatchObject({ target_id: -20, target_slot: 0 })
  }
  const ids = d.inputs[slot].linkIds
  expect(ids).toHaveLength(count)
  expect(ids).toEqual(expect.arrayContaining(links.map((l) => l.id)))
  if (direct)
    expect((d.outputs[0] as { linkIds: number[] }).linkIds).toEqual(ids)
  // Loading can remap IDs. The original prompt is above its twin.
  const prompts = d.nodes
    .filter((node) => node.type === 'CLIPTextEncode')
    .sort((a, b) => a.pos[1] - b.pos[1])
  expect(prompts).toHaveLength(2)
  for (const [index, prompt] of prompts.entries()) {
    const textSlot = prompt.inputs.findIndex((input) => input.name === 'text')
    expect(textSlot).toBeGreaterThanOrEqual(0)
    const wire = links.find((link) => link.target_id === prompt.id)
    if (!direct && index < count) expect(wire?.target_slot).toBe(textSlot)
    else expect(wire).toBeUndefined()
    expect(prompt.inputs[textSlot].link).toBe(wire?.id ?? null)
  }
}
async function visible(page: Page, shown: boolean) {
  const node = new VueNodeHelpers(page).getNodeLocator(HOST_ID)
  await expect(node).toBeVisible()
  const text = node.getByRole('textbox')
  if (shown) await expect(text).toBeVisible()
  else await expect(text).toHaveCount(0)
}

const FIRST_INPUT_ID = '0f07c10e-5705-4764-9b24-b69606c6dbcc'
const SECOND_INPUT_ID = '5d0e9a8b-26a3-4c7d-9e11-000000001645'
const RENAMED = 'caption'
const PIER_TEXT = 'a photo of a pier'

/** Two STRING inputs: `text` feeds the upper prompt, the second the lower. */
function twinInputs(): Seed {
  const w = agentSubgraphTwinPromptsWorkflow()
  const d = w.definitions.subgraphs[0]
  const first = d.inputs[0]
  d.inputs.push({
    ...structuredClone(first),
    id: SECOND_INPUT_ID,
    name: 'text_1',
    linkIds: [60],
    pos: { 0: first.pos[0], 1: first.pos[1] + 160 },
  })
  d.links.push({
    ...d.links[0],
    id: 60,
    origin_slot: d.inputs.length - 1,
    target_id: 12,
  })
  d.state.lastLinkId = 60
  const twin = d.nodes.find((n) => n.id === 12)!
  twin.inputs.find((i) => i.name === 'text')!.link = 60
  // Promoted values in input order: text, seed, then the second text input.
  w.nodes[0].widgets_values = [PIER_TEXT, 0, AGENT_SUBGRAPH_TWIN_TEXT]
  return w
}

/** The peer's definition after it removed the upper prompt's wire. */
function withoutFirstWire() {
  const d = twinInputs().definitions.subgraphs[0]
  d.links = d.links.filter((l) => l.id !== 10)
  d.inputs[0].linkIds = []
  const upper = d.nodes.find((n) => n.id === 10)!
  Object.assign(
    upper.inputs.find((i) => i.name === 'text')!,
    { link: null },
  )
  return d
}

/**
 * The renamed input keeps the lower prompt's wire and the original `text`
 * input, whose wire the peer removed, owns nothing. Inputs are matched by
 * their stable ids and prompts by position, because loading remaps link and
 * node ids.
 */
function checkOwnership(w: Seed, label: string | undefined) {
  const d = w.definitions.subgraphs[0]
  const first = d.inputs.findIndex((i) => i.id === FIRST_INPUT_ID)
  const second = d.inputs.findIndex((i) => i.id === SECOND_INPUT_ID)
  expect(first).toBeGreaterThanOrEqual(0)
  expect(second).toBeGreaterThan(0)
  expect(d.inputs[first]).toMatchObject({ name: 'text', linkIds: [] })
  expect((d.inputs[first] as { label?: string }).label).toBeUndefined()
  expect((d.inputs[second] as { label?: string }).label).toBe(label)
  expect(d.inputs[second].name).toBe('text_1')
  const wires = d.links.filter(
    (l) => l.origin_id === -10 && l.type === 'STRING',
  )
  expect(wires).toHaveLength(1)
  const [wire] = wires
  expect(wire.origin_slot).toBe(second)
  expect(d.inputs[second].linkIds).toEqual([wire.id])
  const [upper, lower] = d.nodes
    .filter((n) => n.type === 'CLIPTextEncode')
    .sort((a, b) => a.pos[1] - b.pos[1])
  const slot = (n: typeof upper) => n.inputs.findIndex((i) => i.name === 'text')
  expect(upper.inputs[slot(upper)].link).toBeNull()
  expect(lower.inputs[slot(lower)].link).toBe(wire.id)
  expect(wire).toMatchObject({ target_id: lower.id, target_slot: slot(lower) })
  expect(lower.widgets_values).toEqual([AGENT_SUBGRAPH_TWIN_TEXT])
}

/** The promoted controls show each input's own value, seed included. */
async function visiblePromoted(page: Page, texts: string[]) {
  const node = new VueNodeHelpers(page).getNodeLocator(HOST_ID)
  await expect(node).toBeVisible()
  const text = node.getByRole('textbox')
  await expect(text).toHaveCount(texts.length)
  for (const [index, value] of texts.entries())
    await expect(text.nth(index)).toHaveValue(value)
  await expect(node.getByRole('spinbutton', { name: 'seed' })).toHaveValue('0')
}

const visibleSurvivor = (page: Page) =>
  visiblePromoted(page, [AGENT_SUBGRAPH_TWIN_TEXT])

async function renameSecondInput(page: Page) {
  const nodes = new VueNodeHelpers(page)
  await nodes.enterSubgraph(HOST_ID)
  const port = page
    .getByTestId(TestIds.subgraphIo.inputPanel)
    .locator('[data-subgraph-port="7"]')
  await port.getByTestId(TestIds.node.slotConnectionDot).dblclick()
  const prompt = page.getByRole('dialog').getByRole('textbox')
  await expect(prompt).toBeVisible()
  await prompt.fill(RENAMED)
  await page.keyboard.press('Enter')
  await expect(prompt).toBeHidden()
}

async function leaveSubgraph(page: Page) {
  await page.getByTestId(TestIds.breadcrumb.back).click()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const graph = window.app!.canvas.graph
        return !!graph && graph === graph.rootGraph
      }),
    )
    .toBe(true)
}

/** Saves a tab and a fresh reopen of that save; both keep the ownership. */
async function saveAndReopen(
  page: Page,
  label: string | undefined,
  reopen: (saved: Seed) => ReturnType<typeof openTab>,
) {
  await visibleSurvivor(page)
  const saved = await saveAndCapture(page, `boundary-rename-${label}`)
  checkOwnership(saved, label)
  const reopened = await reopen(saved)
  try {
    await visibleSurvivor(reopened.page)
    checkOwnership(await saveAndCapture(reopened.page, 'reopened'), label)
  } finally {
    await reopened.close()
  }
}

function stringWires(page: Page) {
  return page.evaluate(
    () =>
      window
        .app!.graph.serialize()
        .definitions?.subgraphs?.[0]?.links?.filter(
          (l) => l.origin_id === -10 && l.type === 'STRING',
        ).length,
  )
}

async function verifyRemoval(
  newIsolatedContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  direct: boolean,
) {
  test.setTimeout(150000)
  const seed = fixture(direct, direct ? 1 : 2)
  const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, seed, catalog)
  const tab = await openTab(newIsolatedContext, agentFlagEnabled, host, seed)
  try {
    await visible(tab.page, !direct)
    check(
      (await tab.page.evaluate(() =>
        window.app!.graph.serialize(),
      )) as unknown as Seed,
      direct,
      direct ? 1 : 2,
    )
    for (const count of direct ? [0] : [1, 0]) {
      tab.socket.send(
        host.seedDefinition(
          fixture(direct, count).definitions
            .subgraphs[0] as unknown as ExportedSubgraph,
        ),
      )
      await expect
        .poll(() =>
          tab.page.evaluate(
            () =>
              window
                .app!.graph.serialize()
                .definitions?.subgraphs?.[0]?.links?.filter(
                  (l) => l.origin_id === -10 && l.type === 'STRING',
                ).length,
          ),
        )
        .toBe(count)
      await visible(tab.page, count > 0)
      const saved = await saveAndCapture(tab.page, `boundary-input-${count}`)
      check(saved, direct, count)
      const reopened = await openTab(
        newIsolatedContext,
        agentFlagEnabled,
        new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog),
        saved,
      )
      try {
        await visible(reopened.page, count > 0)
        check(await saveAndCapture(reopened.page, 'reopened'), direct, count)
      } finally {
        await reopened.close()
      }
    }
  } finally {
    await tab.close()
  }
}

test.describe(
  'Peer boundary input removal',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('two promoted text consumers', async ({
      newIsolatedContext,
      agentFlagEnabled,
    }) => {
      await verifyRemoval(newIsolatedContext, agentFlagEnabled, false)
    })

    test('direct passthrough', async ({
      newIsolatedContext,
      agentFlagEnabled,
    }) => {
      await verifyRemoval(newIsolatedContext, agentFlagEnabled, true)
    })

    test('peer removes one wire while the other promoted text input is renamed', async ({
      newIsolatedContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const seed = twinInputs()
      const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, seed, catalog)
      const renamer = await openTab(
        newIsolatedContext,
        agentFlagEnabled,
        host,
        seed,
      )
      const peer = await openTab(
        newIsolatedContext,
        agentFlagEnabled,
        host,
        seed,
      )
      const both = [renamer, peer]
      try {
        await Promise.all(
          both.map((tab) =>
            visiblePromoted(tab.page, [PIER_TEXT, AGENT_SUBGRAPH_TWIN_TEXT]),
          ),
        )
        await renameSecondInput(renamer.page)
        const removal = host.seedDefinition(
          withoutFirstWire() as unknown as ExportedSubgraph,
        )
        renamer.socket.send(removal)
        peer.socket.send(removal)
        await Promise.all(
          both.map((tab) => expect.poll(() => stringWires(tab.page)).toBe(1)),
        )
        await leaveSubgraph(renamer.page)
        const reopen = (saved: Seed) =>
          openTab(
            newIsolatedContext,
            agentFlagEnabled,
            new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog),
            saved,
          )
        await saveAndReopen(renamer.page, RENAMED, reopen)
        await saveAndReopen(peer.page, undefined, reopen)
      } finally {
        await peer.close()
        await renamer.close()
      }
    })
  },
)
