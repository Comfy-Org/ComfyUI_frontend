import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  assertRunClickableBesideDockedAgent,
  requireBox,
} from '@e2e/fixtures/utils/agentPanelLayout'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'
import type { WorkspaceStore } from '@e2e/types/globals'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import {
  ENTRY_PATHS,
  TOUR_SEEN_SETTING,
} from '@/platform/onboarding/onboardingTours'

const OPEN_STORAGE_KEY = 'Comfy.AgentPanel.open'

async function assertMaximizedAppModeReservation(
  agentPanel: AgentPanel,
  comfyPage: ComfyPage,
  sidebarLocation: 'left' | 'right',
) {
  const page = comfyPage.page
  const rail = page.getByTestId(TestIds.sidebar.toolbar)
  const workspace = page.getByTestId('linear-workspace-column')
  const leftPanel = page.getByTestId('linear-left-panel')
  const rightPanel = page.getByTestId('linear-right-panel')
  const centerPanel = comfyPage.appMode.centerPanel
  const runButton = comfyPage.appMode.runButton
  const workflowTabs = page
    .getByTestId('workflow-tab-strip')
    .filter({ visible: true })
  const viewModeToggle = comfyPage.appMode.workflowActions.viewModeToggle

  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(agentPanel.openButton).toBeVisible()
  await agentPanel.open()
  await comfyPage.appMode.enterAppModeWithInputs([['3', 'seed']])
  await comfyPage.menu.assetsTab.open({ waitForAssets: false })

  await expect(leftPanel).toBeVisible()
  await expect(rightPanel).toBeVisible()
  await expect(runButton).toBeVisible()
  await expect(workflowTabs).toBeVisible()
  await expect(viewModeToggle).toBeVisible()

  const widthBeforeMaximize = (await requireBox(agentPanel.dockedPanel)).width

  await agentPanel.dockedPanel
    .getByRole('button', { name: enMessages.agent.maximize })
    .click()

  await expect(async () => {
    const [
      workspaceBox,
      railBox,
      leftBox,
      centerBox,
      rightBox,
      runButtonBox,
      workflowTabsBox,
      viewModeToggleBox,
      agentBox,
    ] = await Promise.all([
      requireBox(workspace),
      requireBox(rail),
      requireBox(leftPanel),
      requireBox(centerPanel),
      requireBox(rightPanel),
      requireBox(runButton),
      requireBox(workflowTabs),
      requireBox(viewModeToggle),
      requireBox(agentPanel.dockedPanel),
    ])

    await expect(agentPanel.dockedPanel).not.toHaveCSS('position', 'fixed')
    expect(agentBox.width).toBeGreaterThanOrEqual(420)
    expect(agentBox.width).toBeLessThanOrEqual(471)
    expect(Math.round(agentBox.width)).toBe(470)

    expect(workflowTabsBox.x).toBeGreaterThanOrEqual(-1)
    expect(workflowTabsBox.x + workflowTabsBox.width).toBeLessThanOrEqual(1441)
    expect(workflowTabsBox.y + workflowTabsBox.height).toBeLessThanOrEqual(
      agentBox.y + 1,
    )

    expect(workspaceBox.x).toBeGreaterThanOrEqual(-1)
    expect(workspaceBox.x + workspaceBox.width).toBeLessThanOrEqual(1441)
    expect(leftBox.width).toBeGreaterThanOrEqual(311)
    expect(rightBox.width).toBeGreaterThanOrEqual(311)
    expect(centerBox.width).toBeGreaterThanOrEqual(287)

    expect(viewModeToggleBox.x).toBeGreaterThanOrEqual(centerBox.x - 1)
    expect(viewModeToggleBox.x + viewModeToggleBox.width).toBeLessThanOrEqual(
      centerBox.x + centerBox.width + 1,
    )

    for (const box of [
      railBox,
      leftBox,
      centerBox,
      rightBox,
      runButtonBox,
      viewModeToggleBox,
    ]) {
      expect(box.x).toBeGreaterThanOrEqual(workspaceBox.x - 1)
      expect(box.x + box.width).toBeLessThanOrEqual(
        workspaceBox.x + workspaceBox.width + 1,
      )
    }

    const overflowPx = await workspace.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    )
    expect(overflowPx).toBeLessThanOrEqual(1)

    if (sidebarLocation === 'left') {
      expect(railBox.x + railBox.width).toBeLessThanOrEqual(leftBox.x + 1)
      expect(leftBox.x + leftBox.width).toBeLessThanOrEqual(centerBox.x + 1)
      expect(centerBox.x + centerBox.width).toBeLessThanOrEqual(rightBox.x + 1)
      expect(rightBox.x + rightBox.width).toBeLessThanOrEqual(agentBox.x + 1)
    } else {
      expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(leftBox.x + 1)
      expect(leftBox.x + leftBox.width).toBeLessThanOrEqual(centerBox.x + 1)
      expect(centerBox.x + centerBox.width).toBeLessThanOrEqual(rightBox.x + 1)
      expect(rightBox.x + rightBox.width).toBeLessThanOrEqual(railBox.x + 1)
    }
  }).toPass({ timeout: 5_000 })

  await expect(runButton).toBeInViewport({ ratio: 1 })

  await agentPanel.dockedPanel
    .getByRole('button', { name: enMessages.agent.minimize })
    .click()

  await expect(async () => {
    const restoredBox = await requireBox(agentPanel.dockedPanel)
    expect(
      Math.abs(restoredBox.width - widthBeforeMaximize),
    ).toBeLessThanOrEqual(2)
    const overflowPx = await workspace.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    )
    expect(overflowPx).toBeLessThanOrEqual(1)
  }).toPass({ timeout: 5_000 })

  await agentPanel.dockedPanel
    .getByRole('button', { name: enMessages.agent.maximize })
    .click()

  await page.setViewportSize({ width: 1280, height: 720 })

  await expect(async () => {
    await expect(agentPanel.dockedPanel).not.toHaveCSS('position', 'fixed')

    const [
      workspaceBox,
      railBox,
      leftBox,
      centerBox,
      rightBox,
      runButtonBox,
      agentBox,
    ] = await Promise.all([
      requireBox(workspace),
      requireBox(rail),
      requireBox(leftPanel),
      requireBox(centerPanel),
      requireBox(rightPanel),
      requireBox(runButton),
      requireBox(agentPanel.dockedPanel),
    ])

    expect(Math.round(agentBox.width)).toBe(420)
    expect(leftBox.width).toBeGreaterThanOrEqual(311)
    expect(rightBox.width).toBeGreaterThanOrEqual(311)
    expect(centerBox.width).toBeGreaterThanOrEqual(159)

    for (const box of [railBox, leftBox, centerBox, rightBox, runButtonBox]) {
      expect(box.x).toBeGreaterThanOrEqual(workspaceBox.x - 1)
      expect(box.x + box.width).toBeLessThanOrEqual(
        workspaceBox.x + workspaceBox.width + 1,
      )
    }

    const overflowPx = await workspace.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    )
    expect(overflowPx).toBeLessThanOrEqual(1)
  }).toPass({ timeout: 5_000 })

  await runButton.click({ trial: true })

  await comfyPage.menu.assetsTab.close()

  await expect(async () => {
    await expect(agentPanel.dockedPanel).not.toHaveCSS('position', 'fixed')

    const [workspaceBox, railBox, centerBox, runButtonBox, agentBox] =
      await Promise.all([
        requireBox(workspace),
        requireBox(rail),
        requireBox(centerPanel),
        requireBox(runButton),
        requireBox(agentPanel.dockedPanel),
      ])

    const controlsPanel = sidebarLocation === 'left' ? rightPanel : leftPanel
    const controlsBox = await requireBox(controlsPanel)

    expect(agentBox.width).toBeGreaterThanOrEqual(420)
    expect(agentBox.width).toBeLessThanOrEqual(656)
    expect(controlsBox.width).toBeGreaterThanOrEqual(311)
    expect(centerBox.width).toBeGreaterThanOrEqual(255)

    for (const box of [railBox, controlsBox, centerBox, runButtonBox]) {
      expect(box.x).toBeGreaterThanOrEqual(workspaceBox.x - 1)
      expect(box.x + box.width).toBeLessThanOrEqual(
        workspaceBox.x + workspaceBox.width + 1,
      )
    }

    const overflowPx = await workspace.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    )
    expect(overflowPx).toBeLessThanOrEqual(1)
  }).toPass({ timeout: 5_000 })
}

test.describe('In-App Agent panel across view modes', { tag: '@cloud' }, () => {
  test.use({
    initialSettings: {
      [TOUR_SEEN_SETTING]: [...ENTRY_PATHS],
    },
  })
  test.use({ agentPanelInitiallyOpen: false })

  test('T-16 / PM-653 / FE-1298 keeps a single docked panel root and active workflow in app mode', async ({
    agentPanel,
    comfyPage,
  }) => {
    test.setTimeout(30_000)

    const page = comfyPage.page
    const activeWorkflowPath = () =>
      page.evaluate(
        () =>
          (window.app!.extensionManager as WorkspaceStore).workflow
            .activeWorkflow?.path,
      )
    const selectedWorkflowPath = await activeWorkflowPath()

    expect(selectedWorkflowPath).toBeTruthy()

    await expect(agentPanel.openButton).toBeVisible()
    await agentPanel.open()

    await expect(agentPanel.root).toHaveCount(1)
    await expect(agentPanel.root).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate((key) => localStorage.getItem(key), OPEN_STORAGE_KEY),
      )
      .toBe('true')

    await expect(agentPanel.dockedPanelShell).toHaveCSS(
      'border-left-width',
      '0px',
    )

    // Enter app mode: the docked panel re-hosts under LinearView.
    await comfyPage.appMode.toggleAppMode()
    await expect(agentPanel.root).toHaveCount(1)
    await expect(agentPanel.root).toBeVisible()
    await expect.poll(activeWorkflowPath).toBe(selectedWorkflowPath)
    await expect(agentPanel.dockedPanelShell).toHaveCSS(
      'border-left-width',
      '1px',
    )

    // Return to graph mode: the docked panel re-hosts under GraphCanvas.
    await comfyPage.appMode.toggleAppMode()
    await expect(agentPanel.root).toHaveCount(1)
    await expect(agentPanel.root).toBeVisible()
    await expect.poll(activeWorkflowPath).toBe(selectedWorkflowPath)
    await expect(agentPanel.dockedPanelShell).toHaveCSS(
      'border-left-width',
      '0px',
    )
  })

  test('keeps a user-closed panel hidden when toggling app mode and back', async ({
    comfyPage,
  }) => {
    test.setTimeout(30_000)

    const page = comfyPage.page
    const dockedPanel = page.getByTestId('docked-agent-panel')
    const storedOpenState = () =>
      page.evaluate((key) => localStorage.getItem(key), OPEN_STORAGE_KEY)

    await test.step('close and persist the panel state', async () => {
      await expect(dockedPanel).toBeVisible({ timeout: 8_000 })
      await dockedPanel
        .getByRole('button', { name: enMessages.g.close, exact: true })
        .click()
      await expect(dockedPanel).toHaveCount(0)
      await expect.poll(storedOpenState).toBe('false')
    })

    await test.step('keep the panel closed in app mode', async () => {
      await comfyPage.appMode.toggleAppMode()
      await expect(dockedPanel).toHaveCount(0)
      await expect.poll(storedOpenState).toBe('false')
    })

    await test.step('keep the panel closed after returning to graph mode', async () => {
      await comfyPage.appMode.toggleAppMode()
      await expect(dockedPanel).toHaveCount(0)
      await expect.poll(storedOpenState).toBe('false')
    })
  })

  test('activation reopens a stored-closed panel across app mode changes', async ({
    comfyPage,
  }) => {
    test.setTimeout(30_000)

    const page = comfyPage.page
    const dockedPanel = page.getByTestId('docked-agent-panel')
    const storedOpenState = () =>
      page.evaluate((key) => localStorage.getItem(key), OPEN_STORAGE_KEY)

    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [OPEN_STORAGE_KEY, 'false'],
    )
    await comfyPage.workflow.reloadAndWaitForApp()

    await expect(dockedPanel).toBeVisible({ timeout: 8_000 })
    await expect.poll(storedOpenState).toBe('true')

    await comfyPage.appMode.toggleAppMode()
    await expect(dockedPanel).toBeVisible()
    await expect.poll(storedOpenState).toBe('true')

    await comfyPage.appMode.toggleAppMode()
    await expect(dockedPanel).toBeVisible()
    await expect.poll(storedOpenState).toBe('true')
  })

  test('keeps Run clickable beside the docked agent with Assets open at laptop widths (sidebar left)', async ({
    agentPanel,
    comfyPage,
  }) => {
    test.setTimeout(30_000)
    await assertRunClickableBesideDockedAgent(agentPanel, comfyPage)
  })

  test('keeps app-mode workspace controls unclipped when maximizing the agent with sidebar on the left', async ({
    agentPanel,
    comfyPage,
  }) => {
    test.setTimeout(30_000)
    await assertMaximizedAppModeReservation(agentPanel, comfyPage, 'left')
  })

  test.describe('with sidebar on the right', () => {
    test.use({
      initialSettings: {
        [TOUR_SEEN_SETTING]: [...ENTRY_PATHS],
        'Comfy.Sidebar.Location': 'right',
      },
    })

    test('places the agent leftmost, resize handle facing content, and rail outermost right in app mode', async ({
      agentPanel,
      comfyPage,
    }) => {
      test.setTimeout(30_000)

      const page = comfyPage.page
      const rail = page.getByTestId(TestIds.sidebar.toolbar)

      await expect(agentPanel.openButton).toBeVisible()
      await agentPanel.open()
      await comfyPage.appMode.toggleAppMode()

      await expect(agentPanel.root).toHaveCount(1)
      await expect(agentPanel.root).toBeVisible()
      await expect(agentPanel.dockedPanel).toHaveAttribute(
        'data-dock-side',
        'left',
      )
      await expect(agentPanel.resizeHandle).toHaveAttribute(
        'data-handle-side',
        'right',
      )
      await expect(agentPanel.dockedPanelShell).toHaveCSS(
        'border-right-width',
        '1px',
      )
      await expect(agentPanel.dockedPanelShell).toHaveCSS(
        'border-left-width',
        '0px',
      )

      await expect(async () => {
        const viewport = page.viewportSize()
        expect(viewport).not.toBeNull()

        const [agentBox, handleBox, centerBox, railBox] = await Promise.all([
          agentPanel.dockedPanel.boundingBox(),
          agentPanel.resizeHandle.boundingBox(),
          comfyPage.appMode.centerPanel.boundingBox(),
          rail.boundingBox(),
        ])

        expect(agentBox).not.toBeNull()
        expect(handleBox).not.toBeNull()
        expect(centerBox).not.toBeNull()
        expect(railBox).not.toBeNull()

        expect(agentBox!.x).toBeLessThanOrEqual(1)
        expect(agentBox!.x + agentBox!.width).toBeLessThanOrEqual(
          centerBox!.x + 1,
        )
        expect(
          Math.abs(
            handleBox!.x + handleBox!.width - (agentBox!.x + agentBox!.width),
          ),
        ).toBeLessThanOrEqual(2)
        expect(handleBox!.x + handleBox!.width).toBeLessThanOrEqual(
          centerBox!.x + 1,
        )
        expect(centerBox!.x + centerBox!.width).toBeLessThanOrEqual(
          railBox!.x + 1,
        )
        expect(railBox!.x + railBox!.width).toBeGreaterThanOrEqual(
          viewport!.width - 1,
        )
      }).toPass({ timeout: 5_000 })

      await comfyPage.appMode.toggleAppMode()
      await expect(agentPanel.root).toHaveCount(1)
      await expect(agentPanel.root).toBeVisible()
      await expect(agentPanel.dockedPanelShell).toHaveCSS(
        'border-right-width',
        '0px',
      )
    })

    test('keeps Run clickable beside the docked agent with Assets open at laptop widths (sidebar right)', async ({
      agentPanel,
      comfyPage,
    }) => {
      test.setTimeout(30_000)
      await assertRunClickableBesideDockedAgent(agentPanel, comfyPage)
    })

    test('keeps app-mode workspace controls unclipped when maximizing the agent with sidebar on the right', async ({
      agentPanel,
      comfyPage,
    }) => {
      test.setTimeout(30_000)
      await assertMaximizedAppModeReservation(agentPanel, comfyPage, 'right')
    })
  })
})
