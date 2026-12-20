import { expect } from '@playwright/test'
import type { Page, Request } from '@playwright/test'

import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'

const CASE = 'agent-rec-text-only-answer'
const SEVERED_LINK_ID = 1
const SEVERED_TARGET = { node: 6, input: 'clip' }
const SURVIVING_LINK_IDS = [2, 3, 4, 5, 6]
const SEEDED_LINK_IDS = [SEVERED_LINK_ID, ...SURVIVING_LINK_IDS]
const SAVED_NAME = 'Severed link survives reload'
const SEED_NODE_IDS = ['3', '4', '6', '8', '9']

interface DraftGraph {
  links: unknown[]
  nodes: unknown[]
}

function promptRequest(page: Page): Promise<Request> {
  return page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      /\/api\/agent\/threads\/[^/]+\/messages$/.test(
        new URL(request.url()).pathname,
      ),
  )
}

function draftGraph(request: Request): DraftGraph {
  const posted = request.postData()
  const content: unknown = (
    JSON.parse(posted ?? 'null') as { draft?: { content?: unknown } } | null
  )?.draft?.content
  const graph = content as DraftGraph | undefined
  if (!Array.isArray(graph?.links) || !Array.isArray(graph.nodes))
    throw new Error(
      `the turn's POST carried no draft workflow to assert on: ${posted?.slice(0, 300) ?? '<no body>'}`,
    )
  return graph
}

function linkIds(graph: DraftGraph): number[] {
  return graph.links
    .flatMap((link) => {
      const id = Array.isArray(link) ? link[0] : (link as { id?: unknown }).id
      return typeof id === 'number' ? [id] : []
    })
    .sort((a, b) => a - b)
}

function inputLinkIds(node: { inputs?: unknown } | undefined): number[] {
  const inputs = Array.isArray(node?.inputs) ? node.inputs : []
  return inputs.flatMap((input) => {
    if (typeof input !== 'object' || input === null) return []
    const { link } = input as { link?: unknown }
    return typeof link === 'number' ? [link] : []
  })
}

function inputLinkAt(
  graph: DraftGraph,
  nodeId: number,
  inputName: string,
): number | null {
  const node = graph.nodes.find(
    (candidate) => (candidate as { id?: unknown }).id === nodeId,
  ) as { inputs?: unknown } | undefined
  if (node === undefined)
    throw new Error(`the draft workflow has no node ${nodeId}`)
  const inputs = Array.isArray(node.inputs) ? node.inputs : []
  const input = inputs.find(
    (candidate) =>
      typeof candidate === 'object' &&
      candidate !== null &&
      (candidate as { name?: unknown }).name === inputName,
  ) as { link?: unknown } | undefined
  const link = input?.link
  return typeof link === 'number' ? link : null
}

function hostLinkIds(conversation: AgentConversationHarness): number[] {
  return SEED_NODE_IDS.flatMap((id) =>
    inputLinkIds(conversation.hostNode(id)),
  ).sort((a, b) => a - b)
}

async function canvasLinkIds(page: Page): Promise<number[]> {
  const ids = await page.evaluate(() =>
    [...window.app!.graph.links.keys()].map(Number),
  )
  return ids.sort((a, b) => a - b)
}

test.describe(
  'A human link severance survives save and reload in the agent-visible graph',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

    test('keeps the severed connection out of the document the agent reads after a save and reload', async ({
      agentConversation,
      comfyPage,
      page,
    }, testInfo) => {
      test.setTimeout(120_000)

      await agentConversation.persistSavedWorkflow()

      await test.step('bind the seeded workflow and record every view', async () => {
        const seededTurn = promptRequest(page)
        await agentConversation.runTurns()
        await expect
          .poll(() => agentConversation.subscribeCount())
          .toBeGreaterThan(0)
        const seeded = draftGraph(await seededTurn)
        expect(linkIds(seeded)).toEqual(SEEDED_LINK_IDS)
        expect(
          inputLinkAt(seeded, SEVERED_TARGET.node, SEVERED_TARGET.input),
          'positive control: the agent is first handed the connection, so its later absence is a change',
        ).toBe(SEVERED_LINK_ID)
        expect(hostLinkIds(agentConversation)).toEqual(SEEDED_LINK_IDS)
        expect(await canvasLinkIds(page)).toEqual(SEEDED_LINK_IDS)
      })

      await test.step('the user severs one connection on the canvas', async () => {
        await comfyPage.settings.setSetting(
          'Comfy.LinkRelease.Action',
          'no action',
        )
        const targetNode = await comfyPage.nodeOps.getNodeRefById(
          SEVERED_TARGET.node,
        )
        const targetInput = await targetNode.getInputByName(
          SEVERED_TARGET.input,
        )
        const emptyCanvasPosition = await page.evaluate(() => {
          const app = window.app!
          const canvas = app.canvas.canvas
          const bounds = canvas.getBoundingClientRect()

          for (let y = bounds.bottom - 40; y >= bounds.top + 40; y -= 40) {
            for (let x = bounds.left + 40; x <= bounds.right - 40; x += 40) {
              if (document.elementFromPoint(x, y) !== canvas) continue

              const [canvasX, canvasY] = app.clientPosToCanvasPos([x, y])
              if (!app.graph.getNodeOnPos(canvasX, canvasY, app.graph.nodes)) {
                return { x, y }
              }
            }
          }

          throw new Error('No visible empty canvas position found')
        })
        await comfyPage.canvasOps.dragAndDrop(
          await targetInput.getPosition(),
          emptyCanvasPosition,
        )
        await targetInput.expectLinkCount(0)
        await expect
          .poll(() => canvasLinkIds(page), {
            message:
              'exactly the surviving set; the same edge re-created under a fresh id would pass an id-absence check',
          })
          .toEqual(SURVIVING_LINK_IDS)
        await expect
          .poll(
            () =>
              agentConversation.humanOpFrames().flatMap((frame) => frame.ops),
            {
              message:
                'a disconnect op was minted at the command site; op labels carry no link id, so the document checks prove which link went',
            },
          )
          .toEqual(
            expect.arrayContaining([expect.stringMatching(/^disconnect/)]),
          )
      })

      await test.step('the severance reaches the agent-visible document', async () => {
        await expect
          .poll(() => hostLinkIds(agentConversation))
          .toEqual(SURVIVING_LINK_IDS)
        const severedNode = agentConversation.hostNode(
          String(SEVERED_TARGET.node),
        )
        expect(
          severedNode,
          'node 6 is still in the document; hostLinkIds reads node inputs, so a dropped node would look like a clean severance',
        ).toBeDefined()
        expect(inputLinkIds(severedNode)).toEqual([])
      })

      await test.step('the user saves and refreshes the page', async () => {
        await agentConversation.topbar.saveWorkflowAs(SAVED_NAME)
        const savedLinks = (
          (await agentConversation.savedWorkflowContent()).links ?? []
        )
          .map((link) => (Array.isArray(link) ? link[0] : link.id))
          .sort((a, b) => a - b)
        expect(savedLinks).toEqual(SURVIVING_LINK_IDS)
        const restored = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            decodeURIComponent(new URL(response.url()).pathname) ===
              `/api/userdata/workflows/${SAVED_NAME}.json`,
          { timeout: 60_000 },
        )
        await page.reload({ waitUntil: 'domcontentloaded' })
        await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
        await expect(
          agentConversation.topbar.getWorkflowTab(SAVED_NAME),
        ).toBeVisible({ timeout: 30_000 })
        await agentConversation.topbar.getWorkflowTab(SAVED_NAME).click()
        expect((await restored).ok()).toBe(true)
        await expect.poll(() => canvasLinkIds(page)).toEqual(SURVIVING_LINK_IDS)
      })

      await test.step('the agent still reads the connection as gone', async () => {
        const before = agentConversation.subscribeCount()
        const reloadedTurn = promptRequest(page)
        await agentConversation.sendPrompt()
        const reloaded = draftGraph(await reloadedTurn)
        expect(linkIds(reloaded)).toEqual(SURVIVING_LINK_IDS)
        expect(
          inputLinkAt(reloaded, SEVERED_TARGET.node, SEVERED_TARGET.input),
        ).toBeNull()
        await expect
          .poll(() => agentConversation.subscribeCount())
          .toBeGreaterThan(before)
        await expect
          .poll(() => hostLinkIds(agentConversation))
          .toEqual(SURVIVING_LINK_IDS)
        await expect.poll(() => canvasLinkIds(page)).toEqual(SURVIVING_LINK_IDS)
      })

      const after = testInfo.outputPath('after-reload.png')
      await page.screenshot({ path: after })
      await testInfo.attach('after-reload', {
        path: after,
        contentType: 'image/png',
      })
    })
  },
)
