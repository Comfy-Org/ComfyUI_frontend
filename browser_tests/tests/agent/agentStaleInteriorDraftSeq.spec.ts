import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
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
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import type { ParsedAgentPostMessageRequest } from '@e2e/fixtures/parsedAgentPostMessageRequest'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)
const THREAD_ID = '25996000-0000-4000-8000-000000000003'
const MESSAGE_ID = '25996000-0000-4000-8000-000000000002'
const LINK_ID_OFFSET = 500

/**
 * The seed workflow with every interior link id moved by `LINK_ID_OFFSET`:
 * the same wiring the canvas holds, under ids the canvas never uses. The
 * canvas re-mints interior link ids for subgraph input links and on
 * collisions, so a matching canvas can hold its links under other ids.
 */
function seedWithRenumberedInteriorLinks(): typeof subgraphWorkflow {
  const workflow = structuredClone(subgraphWorkflow)
  const move = (id: number) => id + LINK_ID_OFFSET
  for (const definition of workflow.definitions.subgraphs) {
    for (const input of definition.inputs)
      input.linkIds = input.linkIds.map(move)
    for (const node of definition.nodes)
      for (const input of node.inputs)
        if (typeof input.link === 'number') input.link = move(input.link)
    for (const link of definition.links) link.id = move(link.id)
  }
  return workflow
}

function documentSeq(host: HostDoc): number {
  return Number(host.subscribed().data.seq)
}

function documentLinksOf(host: HostDoc, nodeId: string): number[] {
  const definitions =
    zComfyWorkflow.parse(host.projection()).definitions?.subgraphs ?? []
  return definitions.flatMap((definition) =>
    (definition.links ?? [])
      .filter(
        (link) =>
          String(link.origin_id) === nodeId ||
          String(link.target_id) === nodeId,
      )
      .map((link) => link.id),
  )
}

const REPLACEMENT_ENCODER_ID = 50

/** An `add_node` for a copy of the seed text encoder under a new id. */
function replacementEncoder(host: HostDoc) {
  const encoder = (
    zComfyWorkflow.parse(host.projection()).definitions?.subgraphs ?? []
  )
    .flatMap((definition) => definition.nodes)
    .find((node) => String(node.id) === INTERIOR_ID)
  if (!encoder) throw new Error('Missing seed encoder')
  const id = REPLACEMENT_ENCODER_ID
  return {
    op: 'add_node' as const,
    path: [HOST_ID],
    node_id: id,
    class_type: encoder.type,
    pos: [100, 900] as [number, number],
    node: {
      ...encoder,
      id,
      pos: [100, 900] as [number, number],
      inputs: encoder.inputs?.map((input) => ({ ...input, link: null })),
      outputs: encoder.outputs?.map((output) => ({ ...output, links: [] })),
    },
  }
}

/** Opens the panel on the subgraph workflow and records each message post. */
async function openBoundWorkflow(
  page: Page,
  agentFlagEnabled: boolean,
  socket: AgentFollowerHostSocket,
): Promise<ParsedAgentPostMessageRequest[]> {
  const posts: ParsedAgentPostMessageRequest[] = []
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: MESSAGE_ID,
        thread_id: THREAD_ID,
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await page.route('**/api/agent/threads/*/messages', (route) => {
        if (route.request().method() === 'POST')
          posts.push(
            zAgentPostMessageRequest.parse(
              JSON.parse(route.request().postData() ?? '{}'),
            ),
          )
        return route.fallback()
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, subgraphWorkflow)
  const panel = new AgentPanel(page)
  await panel.open()
  await panel.sendMessage('Edit inside the subgraph')
  await socket.waitForSubscribe()
  socket.send({
    type: 'agent_message_done',
    data: { thread_id: THREAD_ID, message_id: MESSAGE_ID, usage: null },
  })
  await expect(panel.sendButton).toBeVisible()
  await expect(new VueNodeHelpers(page).getNodeLocator(HOST_ID)).toBeVisible()
  return posts
}

/** Groups the root host node with Ctrl+G, a canvas edit no op can carry. */
async function groupHostNode(page: Page): Promise<void> {
  const nodes = new VueNodeHelpers(page)
  await nodes.selectNode(HOST_ID)
  await expect(nodes.emphasizedNodes).toHaveCount(1)
  await page.keyboard.press('Control+g')
  await expect
    .poll(() =>
      page.evaluate(() => window.app!.rootGraph.serialize().groups.length),
    )
    .toBe(1)
}

/** The groups the latest posted draft carries. */
function draftGroupCount(posts: ParsedAgentPostMessageRequest[]): number {
  const groups = posts.at(-1)?.draft?.content?.groups
  return Array.isArray(groups) ? groups.length : 0
}

/** Whether the latest posted draft's subgraph definition holds `nodeId`. */
function draftHoldsInterior(
  posts: ParsedAgentPostMessageRequest[],
  nodeId: string,
): boolean {
  const definitions =
    zComfyWorkflow.parse(posts.at(-1)?.draft?.content).definitions?.subgraphs ??
    []
  return definitions.some((definition) =>
    definition.nodes.some((node) => String(node.id) === nodeId),
  )
}

/** The `doc_seq` the next message's draft carries, or null when absent. */
async function nextDraftSeq(
  page: Page,
  posts: ParsedAgentPostMessageRequest[],
): Promise<number | null> {
  const before = posts.length
  await new AgentPanel(page).sendMessage('What is on the canvas now?')
  await expect.poll(() => posts.length).toBe(before + 1)
  const draft = posts[before].draft
  expect(draft?.content).toBeDefined()
  return draft?.doc_seq === undefined ? null : Number(draft.doc_seq)
}

const SUBGRAPH_DEFINITION_ID = subgraphWorkflow.definitions.subgraphs[0].id

/** Interior link ids the canvas holds in the subgraph definition. */
async function definitionLinkIds(page: Page): Promise<number[]> {
  return page.evaluate(
    (id) =>
      [...(window.app!.rootGraph.subgraphs.get(id)?.links.keys() ?? [])]
        .map(Number)
        .sort((a, b) => a - b),
    SUBGRAPH_DEFINITION_ID,
  )
}

/** Opens a blank workflow tab, then returns to the bound one. */
async function reopenBoundWorkflow(
  page: Page,
  socket: AgentFollowerHostSocket,
  whileAway: () => void,
): Promise<void> {
  const topbar = new Topbar(page)
  const subscribes = socket.subscribeCount()
  await topbar.newWorkflowButton.click()
  await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
  whileAway()
  await topbar.getTab(0).click()
  await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
  await expect.poll(() => socket.subscribeCount()).toBeGreaterThan(subscribes)
  await socket.waitForDelivery()
  await expect.poll(() => definitionLinkIds(page)).not.toEqual([])
}

test.describe(
  'Agent draft sequence over subgraph interiors',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5042574500
    test('a tab still showing an interior node the document deleted reports a sequence the document is ahead of', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      host.apply([
        {
          op: 'delete_node',
          path: [HOST_ID],
          node_id: INTERIOR_ID,
          removed_links: documentLinksOf(host, INTERIOR_ID),
        },
      ])
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)
      const nodes = new VueNodeHelpers(page)

      await test.step('the canvas still shows the deleted interior node', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      })

      await test.step('the draft tells the server the document is ahead of it', async () => {
        const seq = await nextDraftSeq(page, posts)
        expect(seq).not.toBeNull()
        expect(seq).toBeLessThan(documentSeq(host))
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051306484
    test('a tab still showing an interior node the document replaced with a same-type node reports a sequence the document is ahead of', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      host.apply([
        {
          op: 'delete_node',
          path: [HOST_ID],
          node_id: INTERIOR_ID,
          removed_links: documentLinksOf(host, INTERIOR_ID),
        },
        replacementEncoder(host),
      ])
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)
      const nodes = new VueNodeHelpers(page)

      await test.step('the canvas shows the deleted node and its replacement', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
        await expect(
          nodes.getNodeLocator(String(REPLACEMENT_ENCODER_ID)),
        ).toBeVisible()
      })

      await test.step('the draft tells the server the document is ahead of it', async () => {
        const seq = await nextDraftSeq(page, posts)
        expect(seq).not.toBeNull()
        expect(seq).toBeLessThan(documentSeq(host))
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5042574497
    test('a tab whose interior matches the document under other link ids reports its sequence', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc(seedWithRenumberedInteriorLinks())
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)
      const nodes = new VueNodeHelpers(page)

      await test.step('the canvas holds every interior link under its own id', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect
          .poll(() =>
            page.evaluate(() =>
              [...window.app!.canvas.graph!.links.keys()]
                .map(Number)
                .sort((a, b) => a - b),
            ),
          )
          .toEqual([10, 11, 12, 13, 14, 15, 16])
      })

      await test.step('the draft carries the document sequence', async () => {
        expect(await nextDraftSeq(page, posts)).toBe(documentSeq(host))
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062704
    test('a tab that adds a group sends no sequence, so the server seeds the group', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)

      await test.step('the user groups the host node', async () => {
        await groupHostNode(page)
      })

      await test.step('the draft carries the group and no sequence', async () => {
        expect(await nextDraftSeq(page, posts)).toBeNull()
        expect(draftGroupCount(posts)).toBe(1)
      })
    })

    // A deletion the document recorded outranks a local edit it cannot see.
    test('a tab holding a deleted interior node and a new group still reports a sequence the document is ahead of', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      host.apply([
        {
          op: 'delete_node',
          path: [HOST_ID],
          node_id: INTERIOR_ID,
          removed_links: documentLinksOf(host, INTERIOR_ID),
        },
      ])
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)

      await test.step('the user groups the host node', async () => {
        await groupHostNode(page)
      })

      await test.step('the draft tells the server the document is ahead of it', async () => {
        const seq = await nextDraftSeq(page, posts)
        expect(seq).not.toBeNull()
        expect(seq).toBeLessThan(documentSeq(host))
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043622059
    test('a tab that deletes an interior node fed from the subgraph input and undoes it lets the server seed the restored node', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'apply',
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)
      const nodes = new VueNodeHelpers(page)
      const seqBefore = documentSeq(host)

      await test.step('the user deletes the interior node and the document records it', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await nodes.deleteNode(INTERIOR_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toHaveCount(0)
        await expect.poll(() => documentSeq(host)).toBeGreaterThan(seqBefore)
        expect(documentLinksOf(host, INTERIOR_ID)).toEqual([])
        await socket.waitForDelivery()
      })

      await test.step('undo restores the node with its subgraph input link', async () => {
        // The delete can record more than one history entry, so undo until
        // the node is back.
        const topbar = new Topbar(page)
        await expect(async () => {
          await topbar.triggerTopbarCommand(['Edit', 'Undo'])
          await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible({
            timeout: 1_000,
          })
        }).toPass({ timeout: 15_000 })
        await expect
          .poll(() =>
            page.evaluate(
              (id) =>
                [...window.app!.canvas.graph!.links.values()].filter(
                  (link) =>
                    String(link.target_id) === id &&
                    String(link.origin_id) === '-10',
                ).length,
              INTERIOR_ID,
            ),
          )
          .toBeGreaterThan(0)
        await socket.waitForDelivery()
      })

      await test.step('the draft carries the restored node and no sequence, so the server seeds it', async () => {
        expect(await nextDraftSeq(page, posts)).toBeNull()
        expect(draftHoldsInterior(posts, INTERIOR_ID)).toBe(true)
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043629518
    test('a tab still holding a renumbered interior link a peer deleted reports a sequence the document is ahead of', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc(seedWithRenumberedInteriorLinks())
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)

      await test.step('a peer deletes the document link the canvas holds as link 10', async () => {
        expect(await definitionLinkIds(page)).toEqual([
          10, 11, 12, 13, 14, 15, 16,
        ])
        socket.send(
          host.deleteInteriorLink(SUBGRAPH_DEFINITION_ID, 10 + LINK_ID_OFFSET),
        )
        await socket.waitForDelivery()
        expect(await definitionLinkIds(page)).toContain(10)
      })

      await test.step('the draft tells the server the document is ahead of it', async () => {
        const seq = await nextDraftSeq(page, posts)
        expect(seq).not.toBeNull()
        expect(seq).toBeLessThan(documentSeq(host))
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5048032294
    test('a reopened tab still holding a renumbered interior link a peer deleted while it was away reports a sequence the document is ahead of', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const host = agentSubgraphHostDoc(seedWithRenumberedInteriorLinks())
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)

      await test.step('the tab matches the document under other link ids', async () => {
        expect(await nextDraftSeq(page, posts)).toBe(documentSeq(host))
        socket.send({
          type: 'agent_message_done',
          data: { thread_id: THREAD_ID, message_id: MESSAGE_ID, usage: null },
        })
        await expect(new AgentPanel(page).sendButton).toBeVisible()
      })

      await test.step('a peer deletes a document link while another workflow is open', async () => {
        await reopenBoundWorkflow(page, socket, () => {
          host.deleteInteriorLink(SUBGRAPH_DEFINITION_ID, 10 + LINK_ID_OFFSET)
        })
        expect(await definitionLinkIds(page)).toContain(10)
      })

      await test.step('the next draft tells the server the document is ahead of it', async () => {
        const seq = await nextDraftSeq(page, posts)
        expect(seq).not.toBeNull()
        expect(seq).toBeLessThan(documentSeq(host))
      })
    })

    // Negative control: a link no frame of this document paired stays seedable.
    test('a reopened tab holding only a new local interior link still sends no sequence', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const host = agentSubgraphHostDoc(seedWithRenumberedInteriorLinks())
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)

      await test.step('the user adds an interior link the document does not hold', async () => {
        await page.evaluate((id) => {
          const subgraph = window.app!.rootGraph.subgraphs.get(id)!
          const encoder = subgraph.nodes.find(
            (node) => node.type === 'CLIPTextEncode',
          )!
          const sampler = subgraph.nodes.find(
            (node) => node.type === 'KSampler',
          )!
          encoder.connect(0, sampler, 'negative')
        }, SUBGRAPH_DEFINITION_ID)
        await expect
          .poll(async () =>
            (await definitionLinkIds(page)).some((id) => id > 16),
          )
          .toBe(true)
      })

      await test.step('reopening keeps the new link seedable', async () => {
        await reopenBoundWorkflow(page, socket, () => {})
        expect(await nextDraftSeq(page, posts)).toBeNull()
      })
    })

    // Own deletion, then Undo, then reopen: the restored links stay seedable.
    test('a reopened tab that deleted a renumbered interior node and undid it lets the server seed the restored node', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const host = agentSubgraphHostDoc(seedWithRenumberedInteriorLinks())
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'apply',
      )
      await socket.install()
      const posts = await openBoundWorkflow(page, agentFlagEnabled, socket)
      const nodes = new VueNodeHelpers(page)
      const seqBefore = documentSeq(host)

      await test.step('the user deletes the interior node and the document records it', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await nodes.deleteNode(INTERIOR_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toHaveCount(0)
        await expect.poll(() => documentSeq(host)).toBeGreaterThan(seqBefore)
        expect(documentLinksOf(host, INTERIOR_ID)).toEqual([])
        await socket.waitForDelivery()
      })

      await test.step('undo restores the node with its renumbered links', async () => {
        const topbar = new Topbar(page)
        await expect(async () => {
          await topbar.triggerTopbarCommand(['Edit', 'Undo'])
          await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible({
            timeout: 1_000,
          })
        }).toPass({ timeout: 15_000 })
        await expect
          .poll(() => definitionLinkIds(page))
          .toEqual(expect.arrayContaining([10, 11]))
        await socket.waitForDelivery()
      })

      await test.step('after reopening, the draft carries the restored node and no sequence', async () => {
        await reopenBoundWorkflow(page, socket, () => {})
        expect(await nextDraftSeq(page, posts)).toBeNull()
        expect(draftHoldsInterior(posts, INTERIOR_ID)).toBe(true)
      })
    })
  },
)
