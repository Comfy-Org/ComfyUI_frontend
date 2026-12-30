import { readFileSync } from 'node:fs'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import connected from '@e2e/assets/agent/minimax-connected.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { MotionGraph } from '@e2e/fixtures/components/MotionGraph'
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

async function reopenWithDefinitions(
  page: Page,
  agentFlagEnabled: boolean,
  file: SavedFile,
  expectedA: string,
) {
  await bootAgentApp(page, agentFlagEnabled, {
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
  await loadSeedIntoActiveTab(page, {
    nodes: file.nodes,
    links: file.links,
  })
  await expect(widget(page, 'a')).toHaveValue(expectedA)
  await expect(widget(page, 'b')).toHaveValue('42')
  await expect(widget(page, 'memo')).toHaveValue('restored')
  await expect(new MotionGraph(page).connectedInput).toBeVisible()
}

/**
 * A second browser that saw the missing node removed attaches to `host` and
 * gets the node back from the host document, then exports what it shows.
 */
async function exportFromOtherTab(
  createContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  host: HostDoc,
  label: 'fresh' | 'attached' | 'muted' | 'rebuilt',
): Promise<SavedFile> {
  const context = await createContext()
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
    await reopenWithDefinitions(reopened, agentFlagEnabled, file, '17')
    if (label === 'attached') {
      await test.step('edit a restored value and reopen the second save independently', async () => {
        const saved = await mockSavedWorkflowPersistence(reopened, workflowId)
        const a = widget(reopened, 'a')
        await a.fill('63')
        await a.blur()
        await expect(a).toHaveValue('63')
        await new Topbar(reopened).saveWorkflowAs('Edited motion')
        await expect.poll(() => saved.savedContent()).toBeTruthy()
        const edited = zComfyWorkflow.parse(JSON.parse(saved.savedContent()!))
        const independent = await createContext()
        try {
          await reopenWithDefinitions(
            await independent.newPage(),
            agentFlagEnabled,
            edited,
            '63',
          )
        } finally {
          await independent.close()
        }
      })
    }
    expect(file.links).toEqual([[expect.any(Number), 1, 0, 3, 0, 'IMAGE']])
    return file
  } finally {
    await context.close()
  }
}

async function deleteAndUndo(page: Page, host: HostDoc) {
  await page.locator('[data-node-id="1"] .lg-node-header').click()
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-node-id="1"]')).toHaveCount(0)
  await expect.poll(() => host.projection().nodes.length).toBe(2)
  await expect(new MotionGraph(page).connectedInput).toHaveCount(0)
  await page.locator('[data-node-id="2"] .lg-node-header').click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('[data-node-id="1"]')).toBeVisible()
  await expect.poll(() => host.projection().nodes.length).toBe(3)
  await expect(new MotionGraph(page).connectedInput).toBeVisible()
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
  async ({ page, createContext, agentFlagEnabled }) => {
    test.setTimeout(180_000)
    const seed = structuredClone(connected) as WorkflowJSON
    const host = new HostDoc(workflowId, structuredClone(seed), catalog)
    const { saved } = await openAttached(page, agentFlagEnabled, host, seed)

    await test.step('delete the missing node and undo while attached', async () => {
      await expect(new MotionGraph(page).connectedInput).toBeVisible()
      await expect(widget(page, 'memo')).toHaveValue('original')
      await deleteAndUndo(page, host)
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
      await exportFromOtherTab(createContext, agentFlagEnabled, fresh, 'fresh'),
    )
    expect(imported).toEqual([{ a: 17, b: 42 }])
    const restored = missingValues(
      await exportFromOtherTab(
        createContext,
        agentFlagEnabled,
        host,
        'attached',
      ),
    )
    expect(restored).toEqual(imported)
  },
)

function missingNodeSetup(scenario: 'muted' | 'rebuilt') {
  const seed = structuredClone(connected) as WorkflowJSON
  if (scenario === 'muted') seed.nodes[0].mode = 2
  const host = new HostDoc(workflowId, structuredClone(seed), catalog)
  // Force the follower to reconstruct the placeholder from named values alone.
  if (scenario === 'rebuilt') {
    seed.nodes = seed.nodes.filter((node) => node.type !== MISSING)
  }
  return { seed, host }
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26130
for (const [scenario, mode] of [
  ['muted', 2],
  ['rebuilt', 0],
] as const) {
  test(
    `Undo preserves ${scenario} missing node values when another tab exports and reopens`,
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    async ({ page, createContext, agentFlagEnabled }) => {
      test.setTimeout(120_000)
      const { seed, host } = missingNodeSetup(scenario)
      const { saved } = await openAttached(page, agentFlagEnabled, host, seed)
      await expect(new MotionGraph(page).connectedInput).toBeVisible()
      await deleteAndUndo(page, host)
      await widget(page, 'memo').fill('restored')
      await widget(page, 'memo').blur()
      await page.keyboard.press('ControlOrMeta+s')
      await expect.poll(() => saved.savedContent()).toContain('"restored"')
      const file = await exportFromOtherTab(
        createContext,
        agentFlagEnabled,
        host,
        scenario,
      )
      expect(missingValues(file)).toEqual([{ a: 17, b: 42 }])
      expect(file.nodes.find((node) => node.type === MISSING)?.mode).toBe(mode)
    },
  )
}
