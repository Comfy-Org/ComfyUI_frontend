import { mergeTests } from '@playwright/test'
import type { Locator, WebSocketRoute } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'

/**
 * PM-1303 / PM-1310: Guard the Flux2ImageNode prompt and layout across
 * repeated generations, including transient progress and output previews.
 *
 * Execution is simulated the way the backend drives it: a real
 * `Comfy.QueuePrompt` through the UI, then the WS frames an API node emits
 * (`progress_text` status lines, an `executed` image, `execution_success`).
 */
const test = mergeTests(comfyPageFixture, webSocketFixture)

const NODE_TITLE = 'Flux.2 Image'
const PROMPT = 'a glorious spooky duck in a cathedral'
const RUNNING_STATUS = 'Status: Running\nTime elapsed: 3s (~117s remaining)'

/**
 * Binary WS frame type 3 (`progress_text`) as a backend that advertises
 * `supports_progress_text_metadata` sends it:
 * [u32 type][u32 promptIdLen][promptId][u32 idLen][id][text].
 */
function progressTextFrame(
  promptId: string,
  nodeId: string,
  text: string
): Buffer {
  const prompt = Buffer.from(promptId, 'utf8')
  const id = Buffer.from(nodeId, 'utf8')
  const body = Buffer.from(text, 'utf8')
  const frame = Buffer.alloc(12 + prompt.length + id.length + body.length)
  let offset = frame.writeUInt32BE(3, 0)
  offset = frame.writeUInt32BE(prompt.length, offset)
  offset += prompt.copy(frame, offset)
  offset = frame.writeUInt32BE(id.length, offset)
  offset += id.copy(frame, offset)
  body.copy(frame, offset)
  return frame
}

function getNode(comfyPage: ComfyPage): Locator {
  return comfyPage.vueNodes.getNodeByTitle(NODE_TITLE)
}

function getPromptBox(comfyPage: ComfyPage): Locator {
  return getNode(comfyPage).getByRole('textbox', { name: 'prompt' })
}

async function startGeneration(
  exec: ExecutionHelper,
  ws: WebSocketRoute,
  nodeId: string
) {
  const jobId = await exec.run()
  exec.executing(jobId, nodeId)
  exec.nodeRunning(jobId, nodeId, 0, 1)
  ws.send(progressTextFrame(jobId, nodeId, RUNNING_STATUS))
  return jobId
}

async function finishGeneration(
  comfyPage: ComfyPage,
  exec: ExecutionHelper,
  jobId: string,
  nodeId: string
) {
  exec.executed(jobId, nodeId, {
    images: [{ filename: 'example.png', subfolder: '', type: 'input' }]
  })
  exec.executing(jobId, null)
  exec.executionSuccess(jobId)
  exec.status(0)
  await expect(
    getNode(comfyPage).getByRole('img', { name: 'View image 1 of 1' })
  ).toBeVisible()
}

/** One full generation of the node the way an API node runs it. */
async function runGeneration(
  comfyPage: ComfyPage,
  exec: ExecutionHelper,
  ws: WebSocketRoute,
  nodeId: string
) {
  const jobId = await startGeneration(exec, ws, nodeId)
  await finishGeneration(comfyPage, exec, jobId, nodeId)
}

/** Prompt widget identity as the widget store and litegraph see it. */
function readPromptWidget(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => {
    const node = window.app!.graph.nodes.find(
      (n) => n.type === 'Flux2ImageNode'
    )
    if (!node) throw new Error('Flux2ImageNode is not on the graph')
    const root = document.getElementById('vue-app') as unknown as {
      __vue_app__: {
        config: {
          globalProperties: { $pinia: { _s: Map<string, unknown> } }
        }
      }
    }
    const store = root.__vue_app__.config.globalProperties.$pinia._s.get(
      'widgetValue'
    ) as {
      getNodeWidgetIds: (graphId: string, nodeId: number | string) => string[]
      getWidget: (id: string) => { type: string; value: unknown } | undefined
    }
    const graphId = window.app!.rootGraph.id
    const promptId = `${graphId}:${node.id}:prompt`
    const progressTextId = `${graphId}:${node.id}:$$node-text-preview`
    return {
      nodeId: String(node.id),
      liteWidgetNames: (node.widgets ?? []).map((w) => w.name),
      liteWidgetType: node.widgets?.find((w) => w.name === 'prompt')?.type,
      storeOrderHasPrompt: store
        .getNodeWidgetIds(graphId, node.id)
        .includes(promptId),
      storeType: store.getWidget(promptId)?.type,
      storeValue: store.getWidget(promptId)?.value,
      storeHasProgressText: store.getWidget(progressTextId) !== undefined,
      autogrowInputs: node.inputs
        .map((input) => input.name)
        .filter((name) => name.startsWith('model.images.'))
    }
  })
}

test.describe(
  'Flux2ImageNode prompt across generations',
  { tag: ['@vue-nodes', '@widget', '@node'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('widgets/flux2_image_node')
      await getPromptBox(comfyPage).fill(PROMPT)
    })

    test('hypothesis A: prompt widget keeps its registered type through two generations', async ({
      comfyPage,
      getWebSocket
    }) => {
      const ws = await getWebSocket()
      const exec = new ExecutionHelper(comfyPage, ws)
      const before = await readPromptWidget(comfyPage)
      expect(before.storeType).toBe('customtext')

      await runGeneration(comfyPage, exec, ws, before.nodeId)
      await runGeneration(comfyPage, exec, ws, before.nodeId)

      const after = await readPromptWidget(comfyPage)
      expect(after).toMatchObject({
        storeType: 'customtext',
        liteWidgetType: 'customtext',
        storeValue: PROMPT
      })
    })

    test('hypothesis B: prompt stays in node.widgets and the widget order through two generations', async ({
      comfyPage,
      getWebSocket
    }) => {
      const ws = await getWebSocket()
      const exec = new ExecutionHelper(comfyPage, ws)
      const before = await readPromptWidget(comfyPage)

      await runGeneration(comfyPage, exec, ws, before.nodeId)
      await runGeneration(comfyPage, exec, ws, before.nodeId)

      const after = await readPromptWidget(comfyPage)
      expect(after.liteWidgetNames).toContain('prompt')
      expect(after.storeOrderHasPrompt).toBe(true)
      expect(after.autogrowInputs).toEqual(before.autogrowInputs)
    })

    test('progress text shows while the node runs and is removed when the generation completes', async ({
      comfyPage,
      getWebSocket
    }) => {
      const ws = await getWebSocket()
      const exec = new ExecutionHelper(comfyPage, ws)
      const { nodeId } = await readPromptWidget(comfyPage)
      const progressText = getNode(comfyPage).getByText('Time elapsed: 3s')

      const jobId = await startGeneration(exec, ws, nodeId)
      await expect(progressText).toBeVisible()

      await finishGeneration(comfyPage, exec, jobId, nodeId)

      await expect(progressText).toBeHidden()
      expect(await readPromptWidget(comfyPage)).toMatchObject({
        liteWidgetNames: expect.not.arrayContaining(['$$node-text-preview']),
        storeHasProgressText: false
      })
    })

    test(
      'prompt text box is still visible after two generations',
      { tag: '@screenshot' },
      async ({ comfyPage, getWebSocket }) => {
        await comfyPage.page.setViewportSize({ width: 1280, height: 900 })
        const ws = await getWebSocket()
        const exec = new ExecutionHelper(comfyPage, ws)
        const { nodeId } = await readPromptWidget(comfyPage)
        const node = getNode(comfyPage)
        const promptBox = getPromptBox(comfyPage)
        await expect(promptBox).toBeVisible()
        await expectElementScreenshot(node, 'flux2-prompt-before-runs.png', {
          maxDiffPixels: 10
        })

        await runGeneration(comfyPage, exec, ws, nodeId)
        await expect(promptBox).toBeVisible()
        await expectElementScreenshot(node, 'flux2-prompt-after-run-1.png', {
          maxDiffPixels: 10
        })

        await runGeneration(comfyPage, exec, ws, nodeId)
        await expect(promptBox).toBeVisible()
        await expect(promptBox).toHaveValue(PROMPT)
        await expectElementScreenshot(node, 'flux2-prompt-after-run-2.png', {
          maxDiffPixels: 10
        })
      }
    )

    test('hypothesis D: prompt text box keeps its height after two generations', async ({
      comfyPage,
      getWebSocket
    }) => {
      const ws = await getWebSocket()
      const exec = new ExecutionHelper(comfyPage, ws)
      const { nodeId } = await readPromptWidget(comfyPage)
      const promptBox = getPromptBox(comfyPage)
      const before = await promptBox.boundingBox()
      expect(before).not.toBeNull()

      await runGeneration(comfyPage, exec, ws, nodeId)
      await runGeneration(comfyPage, exec, ws, nodeId)

      await expect
        .poll(async () => (await promptBox.boundingBox())?.height)
        .toBeGreaterThanOrEqual(before!.height)
    })

    test('resized authored height survives removal and restoration of output previews', async ({
      comfyPage,
      getWebSocket
    }) => {
      await comfyPage.page.setViewportSize({ width: 1440, height: 1200 })
      const ws = await getWebSocket()
      const exec = new ExecutionHelper(comfyPage, ws)
      const { nodeId } = await readPromptWidget(comfyPage)
      const node = await comfyPage.vueNodes.getFixtureByTitle(NODE_TITLE)
      const savedSize = async () =>
        (await comfyPage.workflow.getExportedWorkflow()).nodes.find(
          (entry) => String(entry.id) === nodeId
        )?.size
      const initialSize = await savedSize()
      expect(initialSize).toBeDefined()

      const { resizedSize, expandedHeight, beforeResize } =
        await test.step('resize and persist the authored height', async () => {
          await runGeneration(comfyPage, exec, ws, nodeId)
          const beforeHeight = (await node.boundingBox())?.height
          expect(beforeHeight).toBeDefined()
          const beforeResize = Date.now()
          await node.resizeFromCorner('SE', 0, 83)
          await expect.poll(savedSize).not.toEqual(initialSize)
          await expect
            .poll(async () => (await node.boundingBox())?.height)
            .toBeCloseTo(beforeHeight! + 83, 0)
          const resizedSize = await savedSize()
          const expandedHeight = (await node.boundingBox())?.height
          expect(expandedHeight).toBeDefined()
          return { resizedSize, expandedHeight, beforeResize }
        })

      await test.step('reload and remove the output preview', async () => {
        await comfyPage.workflow.waitForDraftIndexUpdatedSince(beforeResize)
        await comfyPage.workflow.reloadAndWaitForApp()
        await expect(
          getNode(comfyPage).getByRole('img', { name: 'View image 1 of 1' })
        ).toBeHidden()
        await expect
          .poll(async () => (await node.boundingBox())?.height)
          .toBeLessThan(expandedHeight!)
        expect(await savedSize()).toEqual(resizedSize)
      })

      await test.step('restore the output preview', async () => {
        const restoredWs = await getWebSocket()
        await runGeneration(
          comfyPage,
          new ExecutionHelper(comfyPage, restoredWs),
          restoredWs,
          nodeId
        )
        await expect
          .poll(async () => (await node.boundingBox())?.height)
          .toBeCloseTo(expandedHeight!, 0)
        expect(await savedSize()).toEqual(resizedSize)
        await expect(getPromptBox(comfyPage)).toHaveValue(PROMPT)
      })
    })
  }
)

test(
  'classic progress text keeps inline links distinguishable',
  { tag: '@widget' },
  async ({ comfyPage, getWebSocket }) => {
    await comfyPage.workflow.loadWorkflow('widgets/flux2_image_node')
    const ws = await getWebSocket()
    const exec = new ExecutionHelper(comfyPage, ws)
    const { nodeId } = await readPromptWidget(comfyPage)
    const jobId = await startGeneration(exec, ws, nodeId)
    ws.send(
      progressTextFrame(
        jobId,
        nodeId,
        'Read [[documentation|https://example.com]] or https://example.org'
      )
    )
    const links = comfyPage.page.getByRole('link')
    await expect(links).toHaveText(['documentation', 'https://example.org'])
    await expect(links.nth(0)).toHaveCSS('text-decoration-line', 'underline')
    await expect(links.nth(1)).toHaveCSS('text-decoration-line', 'underline')
  }
)
