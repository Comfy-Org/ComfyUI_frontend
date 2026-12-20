import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'
import { ComfyActionbar } from '@e2e/fixtures/components/Actionbar'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'

const UNTOUCHED_CASE = 'agent-rec-set-widget-existing'
const UNTOUCHED_NODE_ID = '6'

const ADD_THEN_SET_CASE = 'agent-rec-add-set-delete'
const ADDED_NODE_ID = '2785690574723683'

test.use({ crdtDebugEnabled: true })

async function enableCrdtDebugPanel(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('Comfy.Agent.CrdtDevPanel.open', 'true')
  })
}

const OUTCOMES_CELL_NOT_YET_PARSEABLE = -1

async function appliedFrameCount(page: Page): Promise<number> {
  const outcomesCell = page
    .locator('[data-testid="crdt-dev-panel"] tr', { hasText: 'outcomes' })
    .locator('td')
    .nth(1)
  const applied = Number.parseInt(
    (await outcomesCell.innerText()).split('/')[1] ?? '',
    10,
  )
  return Number.isNaN(applied) ? OUTCOMES_CELL_NOT_YET_PARSEABLE : applied
}

async function reconcileByReturningToTab(
  page: Page,
  topbar: Topbar,
  agentConversation: AgentConversationHarness,
  throughTurn: number,
  skipTitleCheckForNodeIds?: ReadonlySet<string>,
): Promise<void> {
  const beforeSubscribes = agentConversation.subscribeCount()
  const beforeApplied = await appliedFrameCount(page)
  await topbar.openBlankTabAndReturn()
  await expect
    .poll(() => agentConversation.subscribeCount(), {
      message: 'the rebound follower completed its subscribe round trip',
    })
    .toBeGreaterThanOrEqual(beforeSubscribes + 1)
  await expect
    .poll(() => appliedFrameCount(page), {
      message:
        'the browser applied the catch-up frame before the canvas is read',
    })
    .toBeGreaterThanOrEqual(beforeApplied + 1)
  await agentConversation.expectCanvasReplayed(
    throughTurn,
    skipTitleCheckForNodeIds,
  )
}

test.describe(
  'Agent CRDT reconcile overwrites a locally set node color',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: UNTOUCHED_CASE })

    test.beforeEach(async ({ page }) => enableCrdtDebugPanel(page))

    test('keeps a manually applied node color after an unrelated agent reconcile', async ({
      agentConversation,
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const topbar = new Topbar(page)
      const actionbar = new ComfyActionbar(page)
      const panel = new PropertiesPanel(page)
      const wrapper = agentConversation.vueNodes
        .getNodeLocator(UNTOUCHED_NODE_ID)
        .getByTestId('node-inner-wrapper')
      const lastTurn = agentConversation.conversation.turns.length - 1

      await agentConversation.runTurns()

      const beforeClick = await wrapper.evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      )

      const coloredBackground =
        await test.step('user colors the node from the properties panel', async () => {
          await actionbar.propertiesButton.click()
          await agentConversation.vueNodes.selectNode(UNTOUCHED_NODE_ID)
          await panel.switchToTab('Settings')
          await panel.getColorSwatch('red').click()

          await expect(
            wrapper,
            'the wrapper always has a surface background, so only a change from the pre-click color proves the swatch applied',
          ).not.toHaveCSS('background-color', beforeClick)
          return wrapper.evaluate((el) => getComputedStyle(el).backgroundColor)
        })

      await testInfo.attach('node-colored-before-reconcile', {
        body: await wrapper.screenshot({
          path: testInfo.outputPath('node-colored-before-reconcile.png'),
        }),
        contentType: 'image/png',
      })

      await test.step('an unrelated agent-driven reconcile runs (returning to the tab)', async () => {
        await reconcileByReturningToTab(
          page,
          topbar,
          agentConversation,
          lastTurn,
        )
      })

      await testInfo.attach('node-color-after-reconcile', {
        body: await wrapper.screenshot({
          path: testInfo.outputPath('node-color-after-reconcile.png'),
        }),
        contentType: 'image/png',
      })

      await expect(wrapper).toHaveCSS('background-color', coloredBackground)
    })
  },
)

test.describe(
  'A full workflow-tab reload and a locally renamed node title',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: UNTOUCHED_CASE })

    test.beforeEach(async ({ page }) => enableCrdtDebugPanel(page))

    test('keeps a manual canvas rename after leaving and reloading the workflow tab', async ({
      agentConversation,
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const topbar = new Topbar(page)
      const actionbar = new ComfyActionbar(page)
      const panel = new PropertiesPanel(page)
      const CUSTOM_TITLE = 'My Custom Prompt'
      const titleLocator = agentConversation.vueNodes
        .getNodeLocator(UNTOUCHED_NODE_ID)
        .getByTestId('node-title')
      const lastTurn = agentConversation.conversation.turns.length - 1
      const nodesRenamedOnlyOnCanvas = new Set([UNTOUCHED_NODE_ID])

      await agentConversation.runTurns()

      await test.step('user renames the node from the properties panel', async () => {
        await actionbar.propertiesButton.click()
        await agentConversation.vueNodes.selectNode(UNTOUCHED_NODE_ID)
        await panel.editTitle(CUSTOM_TITLE)
        await expect(titleLocator).toHaveText(CUSTOM_TITLE)
      })

      await testInfo.attach('node-title-before-reconcile', {
        body: await titleLocator.screenshot({
          path: testInfo.outputPath('node-title-before-reconcile.png'),
        }),
        contentType: 'image/png',
      })

      await test.step('leaving and returning fully reloads the workflow tab', async () => {
        await reconcileByReturningToTab(
          page,
          topbar,
          agentConversation,
          lastTurn,
          nodesRenamedOnlyOnCanvas,
        )
      })

      await testInfo.attach('node-title-after-reconcile', {
        body: await titleLocator.screenshot({
          path: testInfo.outputPath('node-title-after-reconcile.png'),
        }),
        contentType: 'image/png',
      })

      await expect(titleLocator).toHaveText(CUSTOM_TITLE)
    })
  },
)

test.describe(
  'Agent CRDT reconcile overwrites a widget mid-edit',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: ADD_THEN_SET_CASE })

    test.beforeEach(async ({ page }) => enableCrdtDebugPanel(page))

    test('preserves a user’s in-progress edit when an agent turn sets the same widget', async ({
      agentConversation,
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const textField = agentConversation.vueNodes
        .getNodeLocator(ADDED_NODE_ID)
        .getByLabel('text', { exact: true })

      await test.step('the agent adds the new (empty) node', async () => {
        await agentConversation.sendPrompt(0)
        await agentConversation.replayResponse(0)
        await agentConversation.waitForTurnComplete()
        await expect(textField).toBeVisible()
      })

      await test.step('the agent is asked to set the same widget, so its request is in flight before the user types', async () => {
        await agentConversation.sendPrompt(1)
      })

      await test.step('the user starts typing into the widget', async () => {
        await textField.click()
        await textField.fill('hello ')
        await expect(textField).toHaveValue('hello ')
      })

      await testInfo.attach('widget-mid-edit-before-reconcile', {
        body: await textField.screenshot({
          path: testInfo.outputPath('widget-mid-edit-before-reconcile.png'),
        }),
        contentType: 'image/png',
      })

      const appliedBeforeTurn = await appliedFrameCount(page)

      await test.step('the agent turn lands while the widget is still focused', async () => {
        await agentConversation.replayResponse(1)
      })

      await test.step('the user keeps typing, unaware anything changed', async () => {
        await textField.pressSequentially('world')
        await agentConversation.waitForTurnComplete()
      })

      await testInfo.attach('widget-mid-edit-after-reconcile', {
        body: await textField.screenshot({
          path: testInfo.outputPath('widget-mid-edit-after-reconcile.png'),
        }),
        contentType: 'image/png',
      })

      await expect
        .poll(() => appliedFrameCount(page), {
          message:
            "the turn's doc frame was applied, so the kept edit proves the remote value was held back, not that it never arrived",
        })
        .toBeGreaterThan(appliedBeforeTurn)

      await expect(textField).not.toHaveValue(/blurry, low quality/)
      await expect(textField).toHaveValue('hello world')
    })
  },
)

test.describe(
  'Completed widget edits survive unrelated agent turns',
  { tag: ['@cloud', '@agent', '@vue-nodes', '@widget'] },
  () => {
    test.use({ conversationCase: UNTOUCHED_CASE })

    test('keeps a completed widget edit after an unrelated agent turn', async ({
      agentConversation,
    }) => {
      test.setTimeout(90_000)
      const textField = agentConversation.vueNodes
        .getNodeLocator(UNTOUCHED_NODE_ID)
        .getByLabel('text', { exact: true })
      const agentEditedField = agentConversation.vueNodes
        .getNodeLocator('3')
        .getByRole('spinbutton', { name: 'steps', exact: true })
      const localValue = 'keep this completed local edit'

      await agentConversation.sendPrompt(0)

      await agentConversation.replayResponse(0, {
        beforeFirstGraphOps: async () => {
          await test.step('the user completes and leaves a widget edit', async () => {
            await textField.fill(localValue)
            await textField.press('Tab')
            await expect(textField).not.toBeFocused()
            await expect(textField).toHaveValue(localValue)
          })
        },
      })
      await agentConversation.waitForTurnComplete()

      await expect(agentEditedField).toHaveValue('30')
      await expect(textField).toHaveValue(localValue)
    })
  },
)
