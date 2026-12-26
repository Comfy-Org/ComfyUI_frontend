import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import {
  GPT_NODE_ID,
  IMAGE_1_NAME,
  SEED_LINK_ID,
  SOURCE_A_ID,
  SOURCE_AGENT_ID,
  autogrowHandWiredLinkTest as test,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

test.use({
  crdtDebugEnabled: true,
  permissions: ['clipboard-read', 'clipboard-write'],
})

const SETTLE_TIMEOUT = 30_000

/** The saved workflow with the document's seed link dropped. */
function withoutSeedLink(workflow: ComfyWorkflowJSON): ComfyWorkflowJSON {
  const copy = structuredClone(workflow)
  copy.links = (copy.links ?? []).filter((raw) =>
    Array.isArray(raw) ? raw[0] !== SEED_LINK_ID : raw.id !== SEED_LINK_ID,
  ) as typeof copy.links
  for (const node of copy.nodes)
    for (const input of node.inputs ?? [])
      if (input.link === SEED_LINK_ID) input.link = null
  return copy
}

async function reloadInPlace(page: Page, workflow: ComfyWorkflowJSON) {
  const version = await page.evaluate(() => window.app!.graph._version)
  await page.evaluate(async (workflow) => {
    const app = window.app!
    const active = (app.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    if (!active) throw new Error('no active workflow to reload')
    await app.loadGraphData(workflow, true, true, active)
  }, workflow)
  await page.waitForFunction(
    ({ id, version }) => {
      const graph = window.app!.graph
      return graph.getNodeById(id) !== null && graph._version !== version
    },
    { id: toNodeId(GPT_NODE_ID), version },
  )
}

/** Makes the next `connect` from the seed source throw, on any graph. */
async function failNextSeedConnect(page: Page) {
  await page.evaluate((sourceId) => {
    const node = window.app!.graph.getNodeById(sourceId)!
    let owner: object = node
    while (!Object.hasOwn(owner, 'connect'))
      owner = Object.getPrototypeOf(owner)
    const proto = owner as { connect: (...args: unknown[]) => unknown }
    const connect = proto.connect
    proto.connect = function (this: { id: unknown }, ...args: unknown[]) {
      if (String(this.id) === String(sourceId)) {
        proto.connect = connect
        throw new Error('Injected reload repair failure')
      }
      return connect.apply(this, args)
    }
  }, toNodeId(SOURCE_A_ID))
}

/** The stale cause in a freshly copied debug report, never a previous copy. */
async function staleCause(page: Page): Promise<string | undefined> {
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await page.getByTestId('crdt-dev-panel-copy-report').click()
  let report = ''
  await expect
    .poll(async () => {
      report = await page.evaluate(() => navigator.clipboard.readText())
      return report.includes('**Stale cause:**')
    })
    .toBe(true)
  return /\*\*Stale cause:\*\* (\S+)/.exec(report)?.[1]
}

async function seedSlotOrigin(page: Page): Promise<string | null> {
  return page.evaluate(
    ({ id, name }) => {
      const node = window.app!.graph.getNodeById(id)
      const index = node?.inputs.findIndex((input) => input.name === name)
      if (!node || index === undefined || index < 0) return null
      const link = node.getInputLink(index)
      return link ? String(link.origin_id) : null
    },
    { id: toNodeId(GPT_NODE_ID), name: IMAGE_1_NAME },
  )
}

test.describe(
  'A failed reload repair keeps the canvas marked out of sync',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 120_000 })

    test('stays stale through an unrelated update and clears once a later reload restores the link', async ({
      autogrowHandWiredLink: { page, host, hostSocket },
    }) => {
      test.info().annotations.push(
        {
          type: 'issue',
          description: 'https://linear.app/comfyorg/issue/FRONT-2682',
        },
        {
          type: 'regression',
          description:
            'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5028603289',
        },
      )
      const saved = withoutSeedLink(
        await page.evaluate(
          async () => (await window.app!.graphToPrompt()).workflow,
        ),
      )
      await expect.poll(() => staleCause(page)).toBe('none')

      await test.step('the reload repair fails to reconnect the seed link', async () => {
        await failNextSeedConnect(page)
        await reloadInPlace(page, saved)
        await expect.poll(() => seedSlotOrigin(page)).toBeNull()
        await expect
          .poll(() => staleCause(page), { timeout: SETTLE_TIMEOUT })
          .toBe('projection_failed')
      })

      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5057958446
      await test.step('a second reload lacks the source and cannot repair the same link', async () => {
        const missingSource = structuredClone(saved)
        missingSource.nodes = missingSource.nodes.filter(
          (node) => String(node.id) !== String(SOURCE_A_ID),
        )
        await reloadInPlace(page, missingSource)
        expect(await seedSlotOrigin(page)).toBeNull()
        expect(await staleCause(page)).toBe('projection_failed')
      })

      await test.step('an unrelated document update does not clear it', async () => {
        hostSocket.send(
          host.apply([
            {
              op: 'set_node_field',
              node_id: SOURCE_AGENT_ID,
              field: 'title',
              value: 'Second reference',
            },
          ]),
        )
        await expect
          .poll(() =>
            page.evaluate(
              (id) => window.app!.graph.getNodeById(id)?.title,
              toNodeId(SOURCE_AGENT_ID),
            ),
          )
          .toBe('Second reference')
        expect(await seedSlotOrigin(page)).toBeNull()
        expect(await staleCause(page)).toBe('projection_failed')
      })

      await test.step('a later reload reconnects the link and clears it', async () => {
        await reloadInPlace(page, saved)
        await expect
          .poll(() => seedSlotOrigin(page), { timeout: SETTLE_TIMEOUT })
          .toBe(String(SOURCE_A_ID))
        await expect
          .poll(() => staleCause(page), { timeout: SETTLE_TIMEOUT })
          .toBe('none')
      })
    })
  },
)
