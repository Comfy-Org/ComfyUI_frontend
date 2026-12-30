import { readFileSync } from 'node:fs'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  base,
  note,
  pairedDefinitions,
  workflow,
  workflowId,
} from '@e2e/fixtures/data/agent/miniMaxMissing'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { turn, widget } from '@e2e/fixtures/helpers/miniMaxTurn'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'

type SavedFile = ReturnType<typeof zComfyWorkflow.parse>

const MISSING = 'MiniMaxH3MotionContext'
const NAME = 'Motion test'
const sink = 'ImageSink'
const objectInfo = {
  ...base,
  [sink]: {
    ...base[note],
    name: sink,
    display_name: sink,
    input: { required: { source: ['IMAGE'] as ['IMAGE'] } },
  },
}
function connectedInput(page: Page) {
  return page.locator('[data-node-id="3"] .lg-slot--input.lg-slot--connected')
}
const catalog = {
  types: { [sink]: { widget_order: [] }, [note]: { widget_order: ['memo'] } },
}

/** The values each missing-type node carries by name in an exported file. */
function missingValues(file: SavedFile) {
  return file.nodes
    .filter((node) => node.type === MISSING)
    .map((node) => node.widgets_values_named ?? null)
}

async function openAttached(
  page: Page,
  agentFlagEnabled: boolean,
  host: HostDoc,
  seed: WorkflowJSON,
) {
  const socket = new AgentFollowerHostSocket(page, workflowId, host, 'apply')
  await socket.install()
  await bootAgentApp(page, agentFlagEnabled, { objectInfo })
  const saved = await mockSavedWorkflowPersistence(page, workflowId)
  await mockAgentSavedWorkflowSidebarFile(page, workflowId, saved)
  await loadSeedIntoActiveTab(page, seed)
  await expect(widget(page, 'memo')).toBeVisible()
  const topbar = new Topbar(page)
  await topbar.saveWorkflowAs(NAME)
  await turn(page, socket, false)
  return { saved, topbar }
}

/**
 * A second browser that saw the missing node removed attaches to `host` and
 * gets the node back from the host document, then exports what it shows.
 */
async function exportFromOtherTab(
  newIsolatedContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  host: HostDoc,
  label: string,
): Promise<SavedFile> {
  const context = await newIsolatedContext()
  try {
    const page = await context.newPage()
    const seed = workflow('named')
    seed.nodes = seed.nodes.filter((node) => node.type !== MISSING)
    const { topbar } = await openAttached(page, agentFlagEnabled, host, seed)
    await expect(page.locator('[data-node-id="1"]')).toBeVisible()
    const download = page.waitForEvent('download')
    await topbar.exportWorkflow(`front5304-${label}`)
    const path = test.info().outputPath(`${label}.json`)
    await (await download).saveAs(path)
    const file = zComfyWorkflow.parse(JSON.parse(readFileSync(path, 'utf8')))
    const reopened = await context.newPage()
    await bootAgentApp(reopened, agentFlagEnabled, {
      objectInfo: {
        ...objectInfo,
        ...pairedDefinitions,
        [MISSING]: {
          ...pairedDefinitions[MISSING],
          output: ['IMAGE'],
          output_name: ['IMAGE'],
          output_is_list: [false],
        },
      },
    })
    await loadSeedIntoActiveTab(reopened, {
      nodes: file.nodes,
      links: file.links,
    })
    await expect(widget(reopened, 'a')).toHaveValue('17')
    await expect(widget(reopened, 'b')).toHaveValue('42')
    await expect(widget(reopened, 'memo')).toHaveValue('restored')
    await expect(connectedInput(reopened)).toBeVisible()
    expect(file.links).toEqual([[expect.any(Number), 1, 0, 3, 0, 'IMAGE']])
    return file
  } finally {
    await context.close()
  }
}

test(
  'a missing node restored by undo while attached reaches another tab with its values, as a fresh import does',
  {
    tag: ['@cloud', '@agent', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5304',
    },
  },
  async ({ page, newIsolatedContext, agentFlagEnabled }) => {
    test.setTimeout(180_000)
    const seed = workflow('named')
    Object.assign(seed.nodes[0], {
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [1] }],
    })
    seed.nodes.push({
      id: 3,
      type: sink,
      pos: [440, 80],
      size: [220, 100],
      inputs: [{ name: 'source', type: 'IMAGE', link: 1 }],
      outputs: [],
      widgets_values: [],
    })
    seed.links = [[1, 1, 0, 3, 0, 'IMAGE']]
    const host = new HostDoc(workflowId, structuredClone(seed), catalog)
    const { saved } = await openAttached(page, agentFlagEnabled, host, seed)

    await test.step('delete the missing node and undo while attached', async () => {
      await expect(connectedInput(page)).toBeVisible()
      await expect(widget(page, 'memo')).toHaveValue('original')
      await page.locator('[data-node-id="1"] .lg-node-header').click()
      await page.keyboard.press('Delete')
      await expect(page.locator('[data-node-id="1"]')).toHaveCount(0)
      await expect.poll(() => host.projection().nodes.length).toBe(2)
      await expect(connectedInput(page)).toHaveCount(0)
      await page.locator('[data-node-id="2"] .lg-node-header').click()
      await page.keyboard.press('ControlOrMeta+z')
      await expect(page.locator('[data-node-id="1"]')).toBeVisible()
      await expect.poll(() => host.projection().nodes.length).toBe(3)
      await expect(connectedInput(page)).toBeVisible()
      await expect(widget(page, 'memo')).toHaveValue('original')
    })

    await widget(page, 'memo').fill('restored')
    await widget(page, 'memo').blur()
    await page.keyboard.press('ControlOrMeta+s')
    await expect.poll(() => saved.savedContent()).toContain('"restored"')
    const file = zComfyWorkflow.parse(JSON.parse(saved.savedContent()!))
    expect(
      file.nodes.filter((n) => n.type === MISSING).map((n) => n.widgets_values),
    ).toEqual([[17, 42]])

    const fresh = new HostDoc(
      workflowId,
      { nodes: file.nodes, links: file.links },
      catalog,
    )
    const imported = missingValues(
      await exportFromOtherTab(
        newIsolatedContext,
        agentFlagEnabled,
        fresh,
        'fresh',
      ),
    )
    expect(imported).toEqual([{ a: 17, b: 42 }])
    const restored = missingValues(
      await exportFromOtherTab(
        newIsolatedContext,
        agentFlagEnabled,
        host,
        'attached',
      ),
    )
    expect(restored).toEqual(imported)
  },
)
