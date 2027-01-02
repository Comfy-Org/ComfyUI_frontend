import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { QueuedExecution } from '@e2e/fixtures/queuedExecutionFixture'
import { queuedExecutionFixture as test } from '@e2e/fixtures/queuedExecutionFixture'

test.use({ initialSettings: { 'Comfy.Minimap.Visible': false } })

async function verifySeedControl(
  comfyPage: ComfyPage,
  queuedExecution: QueuedExecution,
  initializeState: boolean,
) {
  const seedWidget = comfyPage.vueNodes.getWidgetRowByLabel('', 'seed')
  const { input, valueControl } =
    comfyPage.vueNodes.getInputNumberControls(seedWidget)

  if (initializeState) {
    await input.fill('1')
    await input.blur()
    await valueControl.click()
    await comfyPage.page.getByRole('radio', { name: 'increment' }).click()
    await comfyPage.keyboard.press('Escape')
  }

  const job = await queuedExecution.capture(() => comfyPage.runButton.click())
  job.start()
  job.finish()
  await expect(input).toHaveValue('2')
}

test(
  'Seed handling',
  { tag: '@vue-nodes' },
  async ({ comfyPage, queuedExecution }) => {
    await test.step('seed updates on generation', async () => {
      await verifySeedControl(comfyPage, queuedExecution, true)
    })

    await test.step('subgraph seed updates on generation', async () => {
      await comfyPage.subgraph.convertDefaultKSamplerToSubgraph()
      await verifySeedControl(comfyPage, queuedExecution, true)
    })
  },
)

for (const workflow of ['link-seed', 'proxy-seed', 'zit-seed']) {
  test(
    `seed updates for old workflow: ${workflow}`,
    { tag: '@vue-nodes' },
    async ({ comfyPage, queuedExecution }) => {
      await comfyPage.workflow.loadWorkflow(`subgraphs/${workflow}`)
      await verifySeedControl(comfyPage, queuedExecution, false)
    },
  )
}
