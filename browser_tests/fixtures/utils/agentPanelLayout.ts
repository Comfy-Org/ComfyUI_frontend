import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { TestIds } from '@e2e/fixtures/selectors'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

export const AGENT_LAYOUT_SIDE_CASES = [
  {
    sidebarLocation: 'left',
    regionOrder: ['workspace', 'agent', 'properties'],
    dragTargetX: 10,
  },
  {
    sidebarLocation: 'right',
    regionOrder: ['properties', 'agent', 'workspace'],
    dragTargetX: 1430,
  },
] as const

export async function requireBox(locator: Locator) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!
}

export async function assertActionBarControlsUnclipped(
  actionBarCard: Locator,
  leftBound: number,
  rightBound: number,
) {
  const cardBox = await requireBox(actionBarCard)
  expect(cardBox.x).toBeGreaterThanOrEqual(leftBound - 1)
  expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(rightBound + 1)

  const buttons = actionBarCard.locator('button:visible')
  const count = await buttons.count()
  expect(count).toBeGreaterThan(0)

  for (let index = 0; index < count; index++) {
    const button = buttons.nth(index)
    const box = await requireBox(button)
    expect(box.x).toBeGreaterThanOrEqual(cardBox.x - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1)
    expect(box.x).toBeGreaterThanOrEqual(leftBound - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(rightBound + 1)
    await expect(button).toBeInViewport({ ratio: 1 })
  }
}

export function tabStartControl(
  sidebarLocation: 'left' | 'right',
  properties: Locator,
  actionBarCard: Locator,
) {
  return sidebarLocation === 'right'
    ? properties.getByRole('button', {
        name: enMessages.rightSidePanel.togglePanel,
      })
    : actionBarCard.locator('button:not([disabled])').first()
}

export async function collectTabRegionTransitions(
  page: Page,
  regionCount: number,
) {
  const classifyActiveElement = () =>
    page.evaluateHandle(
      ({ actionBarCardTestId, propertiesTestId }) => {
        const active = document.activeElement
        let region: string | null = null
        if (active) {
          if (active.closest(`[data-testid="${propertiesTestId}"]`))
            region = 'properties'
          else if (active.closest('[data-testid="docked-agent-panel"]'))
            region = 'agent'
          else if (
            active.closest(`[data-testid="${actionBarCardTestId}"]`) ||
            active.closest('#graph-canvas-panel')
          )
            region = 'workspace'
        }
        return {
          active,
          region,
          isDocumentRoot:
            !active ||
            active === document.body ||
            active === document.documentElement,
        }
      },
      {
        actionBarCardTestId: TestIds.topbar.actionBarCard,
        propertiesTestId: TestIds.propertiesPanel.root,
      },
    )

  const transitions: string[] = []
  const seenRegions = new Set<string>()
  let previous = await classifyActiveElement()
  const initialRegion = await previous.evaluate((state) => state.region)
  if (initialRegion) {
    transitions.push(initialRegion)
    seenRegions.add(initialRegion)
  }

  try {
    for (let step = 0; step < 80 && transitions.length < regionCount; step++) {
      await page.keyboard.press('Tab')
      const current = await classifyActiveElement()
      const stepState = await page.evaluate(
        ([prev, curr]) => {
          const movedBackward =
            prev.active !== null &&
            curr.active !== null &&
            prev.active !== curr.active &&
            Boolean(
              prev.active.compareDocumentPosition(curr.active) &
              Node.DOCUMENT_POSITION_PRECEDING,
            )
          return {
            region: curr.region,
            wrapped: curr.isDocumentRoot || movedBackward,
          }
        },
        [previous, current] as const,
      )
      await previous.dispose()
      previous = current

      expect(
        stepState.wrapped,
        `Tab focus wrapped at step ${step + 1} after visiting [${transitions.join(', ')}]`,
      ).toBe(false)

      if (stepState.region && stepState.region !== transitions.at(-1)) {
        expect(
          seenRegions.has(stepState.region),
          `Tab focus returned to earlier region "${stepState.region}" after [${transitions.join(', ')}]`,
        ).toBe(false)
        seenRegions.add(stepState.region)
        transitions.push(stepState.region)
      }
    }
  } finally {
    await previous.dispose()
  }

  return transitions
}

export async function assertRunClickableBesideDockedAgent(
  agentPanel: AgentPanel,
  comfyPage: ComfyPage,
) {
  const page = comfyPage.page
  const runButton = comfyPage.appMode.runButton

  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(agentPanel.openButton).toBeVisible()
  await agentPanel.open()
  await comfyPage.appMode.enterAppModeWithInputs([['3', 'seed']])
  await comfyPage.menu.assetsTab.open({ waitForAssets: false })
  await expect(page.getByTestId('linear-left-panel')).toBeVisible()
  await expect(page.getByTestId('linear-right-panel')).toBeVisible()

  for (const width of [1366, 1280]) {
    await page.setViewportSize({ width, height: 768 })
    await expect(agentPanel.dockedPanel).not.toHaveCSS('position', 'fixed')
    await expect(agentPanel.dockedPanel).toHaveCSS('width', '420px')
    await expect(runButton).toBeInViewport({ ratio: 1 })
    await runButton.click({ trial: true })
  }
}
