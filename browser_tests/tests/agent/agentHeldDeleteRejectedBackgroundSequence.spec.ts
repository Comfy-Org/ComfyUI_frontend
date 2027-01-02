// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5059230615
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5059230612
// A reloaded tab resends a restored deletion of a subgraph prompt, and the host
// refuses it while another workflow, at a different document sequence, owns the
// canvas. The refusal therefore settles on a background workflow. Returning to
// that workflow must build the prompt again from its own document, whichever
// workflow is further ahead, and also when another browser tab has meanwhile
// signed in as someone else. The other workflow never gains the prompt.
import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_TWIN_TEXT,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocAs,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphTwinPromptsWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { WEB_SESSION } from '@e2e/fixtures/data/webSession'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const OTHER_WORKFLOW_ID = 'b2c0f3d1-7e4a-4c55-9a61-26079a5f0633'
const OTHER_WORKFLOW_NAME = 'Other sequence'
const OLDER_ID = 2 ** 41 + 50
const OLDER_TEXT = 'older peer'
const OLDER_POS = [1300, 900]
const LATER_TEXT = 'later host edit'
const seed = agentSubgraphTwinPromptsWorkflow()
const definition = seed.definitions.subgraphs[0]
const ALL_TEXTS = [
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_TWIN_TEXT,
  OLDER_TEXT,
].sort()
const KEPT_TEXTS = [
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_TWIN_TEXT,
].sort()

function addPrompt(id: number, pos: readonly number[], text: string) {
  const node = structuredClone(definition.nodes.find((n) => n.id === 10)!)
  return {
    op: 'add_node' as const,
    path: [HOST_ID],
    node_id: id,
    class_type: 'CLIPTextEncode',
    pos: [pos[0], pos[1]],
    node: {
      ...node,
      id,
      pos: [pos[0], pos[1]],
      inputs: node.inputs.map((input) => ({ ...input, link: null })),
      outputs: node.outputs.map((output) => ({ ...output, links: [] })),
      widgets_values: [text],
    },
  }
}

function setText(host: HostDoc, nodeId: number, value: string) {
  return host.apply([
    {
      op: 'set_widget',
      node_id: nodeId,
      widget: 'text',
      value,
      path: [HOST_ID, String(nodeId)],
      inner_widget: 'text',
    },
  ])
}

/** The CLIPTextEncode texts in the host document's first definition. */
function promptTexts(host: HostDoc): string[] {
  const workflow = host.projection() as unknown as {
    definitions?: {
      subgraphs?: { nodes: { type?: string; widgets_values?: unknown }[] }[]
    }
  }
  return (workflow.definitions?.subgraphs?.[0]?.nodes ?? [])
    .filter((node) => node.type === 'CLIPTextEncode')
    .map((node) => String((node.widgets_values as unknown[] | undefined)?.[0]))
    .sort((a, b) => a.localeCompare(b))
}

/** The CLIPTextEncode texts in the open workflow's subgraph definition. */
function livePromptTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const subgraph = [...window.app!.graph.subgraphs.values()].at(0)
    return (subgraph?.nodes ?? [])
      .filter((n) => n.type === 'CLIPTextEncode')
      .map((n) => String(n.widgets?.find((w) => w.name === 'text')?.value))
      .sort((a, b) => a.localeCompare(b))
  })
}

/** The node types of the open workflow's root graph. */
function canvasNodeTypes(page: Page): Promise<string[]> {
  return page.evaluate(() => window.app!.rootGraph.nodes.map((n) => n.type))
}

/** The CLIPTextEncode texts of every workflow draft payload in IndexedDB. */
function draftPromptTexts(page: Page): Promise<string[][]> {
  return page.evaluate(
    () =>
      new Promise<string[][]>((resolve, reject) => {
        const request = indexedDB.open('comfy-workflow-drafts')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          if (!db.objectStoreNames.contains('payloads')) {
            db.close()
            resolve([])
            return
          }
          const all = db
            .transaction('payloads', 'readonly')
            .objectStore('payloads')
            .getAll()
          all.onerror = () => reject(all.error)
          all.onsuccess = () => {
            db.close()
            resolve(
              (all.result as { data?: unknown }[])
                .map((payload) => payload.data)
                .filter((data): data is string => typeof data === 'string')
                .map((data) => {
                  const nodes =
                    (
                      JSON.parse(data) as {
                        definitions?: {
                          subgraphs?: {
                            nodes: { type?: string; widgets_values?: unknown }[]
                          }[]
                        }
                      }
                    ).definitions?.subgraphs?.[0]?.nodes ?? []
                  return nodes
                    .filter((node) => node.type === 'CLIPTextEncode')
                    .map((node) =>
                      String(
                        (node.widgets_values as unknown[] | undefined)?.[0],
                      ),
                    )
                    .sort((a, b) => a.localeCompare(b))
                }),
            )
          }
        }
      }),
  )
}

/**
 * Replaces the signed-in Firebase user from another browser tab, which is
 * what a sign-in elsewhere does: this tab hears the storage event.
 */
async function signInElsewhere(page: Page, uid: string): Promise<void> {
  const user = { ...WEB_SESSION.user, id: uid, email: `${uid}@test.comfy.org` }
  await page.evaluate(
    (key) => localStorage.setItem(key, 'true'),
    `Comfy.AgentPanel.onboarded.${uid}.ws-personal`,
  )
  await page.route('**/api/auth/session', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill(jsonRoute({ ...WEB_SESSION, user }))
      : route.fallback(),
  )
  await page.route('**/api/auth/token', (route) =>
    route.fulfill(
      jsonRoute({
        token: `mock-workspace-token-${uid}`,
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        user_id: uid,
        workspace: { id: 'ws-personal', name: 'Personal', type: 'personal' },
        role: 'owner',
        permissions: ['owner:*'],
      }),
    ),
  )
  await inAnotherTab(page, (otherTab) =>
    otherTab.evaluate((uid) => {
      const key = Object.keys(localStorage).find((k) =>
        k.startsWith('firebase:authUser:'),
      )
      if (!key) throw new Error('No signed-in Firebase user to replace')
      const signedIn = JSON.parse(localStorage.getItem(key) ?? '{}')
      localStorage.setItem(
        key,
        JSON.stringify({
          ...signedIn,
          uid,
          email: `${uid}@test.comfy.org`,
          displayName: uid,
        }),
      )
    }, uid),
  )
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
}

/** The signed-in user the Agent's workflow bindings are scoped to. */
function boundUser(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('Comfy.Agent.WorkflowTabBindings:'))
      .map((k) => k.split(':')[1]),
  )
}

async function openTab(page: Page, agentFlagEnabled: boolean, host: HostDoc) {
  const socket = new AgentFollowerHostSocket(
    page,
    AGENT_SUBGRAPH_WORKFLOW_ID,
    host,
    'hold',
  )
  await socket.install()
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '26079633-0000-4000-8000-000000000000',
        thread_id: '26079633-0000-4000-8000-000000000010',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, seed)
  const panel = new AgentPanel(page)
  await panel.open()
  await panel.sendMessage('Edit inside the subgraph')
  await socket.waitForSubscribe()
  const nodes = new VueNodeHelpers(page)
  await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
  await nodes.enterSubgraph(HOST_ID)
  return { socket, nodes }
}

/** Ends the outage and starts a new chat so the follower subscribes. */
async function reattach(page: Page, socket: AgentFollowerHostSocket) {
  const connectionsBefore = socket.connectionCount()
  socket.endAgentOutage()
  await expect
    .poll(() => socket.connectionCount(), { timeout: 60_000 })
    .toBeGreaterThan(connectionsBefore)
  await startChat(page, socket)
}

/** Starts a new chat on the visible workflow, which binds and subscribes it. */
async function startChat(page: Page, socket: AgentFollowerHostSocket) {
  const subscribesBefore = socket.subscribeCount()
  await new AgentPanel(page).open()
  const composer = page.getByRole('textbox', {
    name: 'Describe what you want to create',
  })
  const send = page.getByRole('button', { name: 'Send' })
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(async () => {
    await composer.fill('Edit inside the subgraph again')
    await expect(send).toBeEnabled({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await send.click()
  await expect
    .poll(() => socket.subscribeCount(), { timeout: 30_000 })
    .toBeGreaterThan(subscribesBefore)
}

/** The seq the host's next subscribe answer reports. */
function seqOf(host: HostDoc): number {
  return Number(host.subscribed().data.seq)
}

/** Advances `host` with empty steps until it reports `seq`. */
function advanceTo(host: HostDoc, seq: number): void {
  while (seqOf(host) < seq) host.apply([])
}

const LEAD = 400
const NOTHING = async () => {}
/** Another browser tab signs in as someone else. */
async function signInElsewhereAndWait(page: Page): Promise<void> {
  await signInElsewhere(page, 'test-user-elsewhere')
  await expect
    .poll(() => boundUser(page), { timeout: 30_000 })
    .toContain('test-user-elsewhere')
}
const CASES = [
  {
    label: 'far ahead of',
    prepare: (_host: HostDoc) => {},
    gap: LEAD,
    elsewhere: NOTHING,
  },
  {
    label: 'far behind',
    prepare: (host: HostDoc) => advanceTo(host, seqOf(host) + LEAD),
    gap: -LEAD,
    elsewhere: NOTHING,
  },
  {
    label: 'far ahead of, after a sign-in elsewhere,',
    prepare: (_host: HostDoc) => {},
    gap: LEAD,
    elsewhere: signInElsewhereAndWait,
  },
]

test.describe(
  'Agent held deletion refused on a background workflow',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    for (const { label, prepare, gap, elsewhere } of CASES)
      test(`rebuilds the refused prompt when the visible workflow is ${label} the background document`, async ({
        page,
        agentFlagEnabled,
      }, testInfo) => {
        test.setTimeout(240_000)
        const host = agentSubgraphHostDocFor(seed)
        host.apply([addPrompt(OLDER_ID, OLDER_POS, OLDER_TEXT)])
        prepare(host)
        const { socket, nodes } = await openTab(page, agentFlagEnabled, host)
        await expect
          .poll(() => livePromptTexts(page), { timeout: 15_000 })
          .toEqual(ALL_TEXTS)

        // 1. Delete the prompt; the host never receives it before a reload.
        await nodes.deleteNode(String(OLDER_ID))
        await expect
          .poll(() => draftPromptTexts(page), { timeout: 15_000 })
          .toContainEqual(KEPT_TEXTS)
        await socket.beginAgentOutage()
        socket.dropHeldClientOps()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(page)
        await expect
          .poll(() => livePromptTexts(page), { timeout: 30_000 })
          .toEqual(KEPT_TEXTS)

        // 2. Reattach: the restored deletion is resent and the host's refusal
        //    is held back, so the prompt stays held off the canvas.
        socket.rejectHumanBatches(1, { held: true })
        await reattach(page, socket)
        await expect
          .poll(() => socket.heldRejectionCount(), { timeout: 30_000 })
          .toBe(1)
        await expect
          .poll(() => livePromptTexts(page), { timeout: 15_000 })
          .toEqual(KEPT_TEXTS)

        // 3. Another workflow at a different sequence takes the canvas.
        const other = agentSubgraphHostDocAs(OTHER_WORKFLOW_ID, {
          ...structuredClone(seed),
          nodes: [],
          links: [],
          groups: [],
          definitions: { subgraphs: [] },
        })
        advanceTo(other, Math.max(1, seqOf(host) + gap))
        const seqs = { background: seqOf(host), visible: seqOf(other) }
        await testInfo.attach('seqs.json', {
          body: JSON.stringify(seqs),
          contentType: 'application/json',
        })
        expect(seqs.visible - seqs.background).toBe(gap)
        socket.addWorkflow(OTHER_WORKFLOW_ID, other)
        const otherSubscribes = socket.subscribeCount(OTHER_WORKFLOW_ID)
        socket.send({
          type: 'agent_active_tab',
          data: { workflow_id: OTHER_WORKFLOW_ID, name: OTHER_WORKFLOW_NAME },
        })
        const topbar = new Topbar(page)
        await expect(topbar.getActiveTab()).toContainText(OTHER_WORKFLOW_NAME)
        await expect
          .poll(() => socket.subscribeCount(OTHER_WORKFLOW_ID), {
            timeout: 30_000,
          })
          .toBeGreaterThan(otherSubscribes)

        // 4. The host's refusal now reaches the background workflow. The
        //    visible workflow stays empty.
        socket.releaseRejections()
        await expect
          .poll(() => socket.heldRejectionCount(), { timeout: 15_000 })
          .toBe(0)
        await expect
          .poll(() => canvasNodeTypes(page), { timeout: 5_000 })
          .toEqual([])

        // 5. Optionally another browser tab signs in as someone else.
        await elsewhere(page)

        // 6. Back on the first workflow, its document still holds the prompt.
        //    A tab click alone does not move the Agent off the other
        //    workflow, so a new chat binds this one again.
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await startChat(page, socket)
        await expect
          .poll(() => livePromptTexts(page), { timeout: 20_000 })
          .toEqual(ALL_TEXTS)
        await testInfo.attach('canvas-after-return.json', {
          body: JSON.stringify({ live: await livePromptTexts(page) }),
          contentType: 'application/json',
        })

        // 7. The rebuilt prompt is a live node: a later host edit reaches it.
        socket.send(setText(host, OLDER_ID, LATER_TEXT))
        await expect
          .poll(() => livePromptTexts(page), { timeout: 15_000 })
          .toEqual([...KEPT_TEXTS, LATER_TEXT].sort())
        expect(promptTexts(host)).toEqual([...KEPT_TEXTS, LATER_TEXT].sort())

        // 8. The other workflow never gained it.
        await topbar.getTab(1).click()
        await expect(topbar.getActiveTab()).toContainText(OTHER_WORKFLOW_NAME)
        await expect
          .poll(() => canvasNodeTypes(page), { timeout: 10_000 })
          .toEqual([])
      })
  },
)
