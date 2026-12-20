import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'
import {
  dismissErrorOverlay,
  loadWorkflowAndOpenErrorsTab,
} from '@e2e/fixtures/helpers/ErrorsTabHelper'

test.describe('Errors tab - Missing nodes', { tag: ['@ui', '@canvas'] }, () => {
  test.use({ initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true } })

  test('Should show missing node pack card with guidance', async ({
    comfyPage,
  }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_nodes')

    const missingNodeGroup = comfyPage.page.getByTestId(
      TestIds.dialogs.missingNodePacksGroup,
    )

    await expect(
      comfyPage.page.getByTestId(TestIds.dialogs.missingNodeCard),
    ).toBeVisible()
    await expect(missingNodeGroup).toBeVisible()
    await expect(
      missingNodeGroup.getByTestId(TestIds.dialogs.errorGroupDisplayMessage),
    ).toHaveText(/\S/)
  })

  test('Should open the panel on the Issues tab from the actionbar button', async ({
    comfyPage,
  }) => {
    const panel = new PropertiesPanel(comfyPage.page)
    await comfyPage.workflow.loadWorkflow('missing/missing_nodes')
    await dismissErrorOverlay(comfyPage)

    await test.step('Opens on Issues', async () => {
      await panel.open(comfyPage.actionbar.propertiesButton)
      await expect(panel.errorsTab).toHaveAttribute('aria-selected', 'true')
    })

    await test.step('Reopens on Issues after the user chose Parameters', async () => {
      await panel.switchToTab('Parameters')
      await expect(panel.getTab('Parameters')).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await panel.close()
      await panel.open(comfyPage.actionbar.propertiesButton)
      await expect(panel.errorsTab).toHaveAttribute('aria-selected', 'true')
    })
  })

  test('Should keep the missing node pack card after submitting a prompt', async ({
    comfyPage,
  }) => {
    test.info().annotations.push({
      type: 'regression',
      description:
        'Submitting a prompt cleared missing-node state, emptying the Errors tab',
    })

    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_nodes')

    const missingNodeCard = comfyPage.page.getByTestId(
      TestIds.dialogs.missingNodeCard,
    )
    await expect(missingNodeCard).toBeVisible()

    const prompted = comfyPage.page.waitForResponse((response) =>
      response.url().includes('/api/prompt'),
    )
    await comfyPage.runButton.click()
    await prompted

    await expect(missingNodeCard).toBeVisible()
    await expect(missingNodeCard.getByText('Unknown pack')).toBeVisible()
  })

  test('Should show unknown pack node rows by default', async ({
    comfyPage,
  }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_nodes')

    const missingNodeCard = comfyPage.page.getByTestId(
      TestIds.dialogs.missingNodeCard,
    )
    await expect(missingNodeCard.getByText('Unknown pack')).toBeVisible()
    await expect(
      missingNodeCard.getByRole('button', {
        name: 'UNKNOWN NODE',
        exact: true,
      }),
    ).toBeVisible()
  })

  test('Should show subgraph missing node rows by default', async ({
    comfyPage,
  }) => {
    await loadWorkflowAndOpenErrorsTab(
      comfyPage,
      'missing/missing_nodes_in_subgraph',
    )

    const missingNodeCard = comfyPage.page.getByTestId(
      TestIds.dialogs.missingNodeCard,
    )
    await expect(
      missingNodeCard.getByRole('button', {
        name: 'MISSING_NODE_TYPE_IN_SUBGRAPH',
        exact: true,
      }),
    ).toBeVisible()
  })

  test('Should locate missing node from the row label', async ({
    comfyPage,
  }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_nodes')

    const missingNodeCard = comfyPage.page.getByTestId(
      TestIds.dialogs.missingNodeCard,
    )
    await comfyPage.canvasOps.pan({ x: -800, y: -800 }, { x: 200, y: 500 })
    const offsetBeforeLocate = await comfyPage.canvasOps.getOffset()

    await missingNodeCard
      .getByRole('button', { name: 'UNKNOWN NODE', exact: true })
      .click()

    await expect
      .poll(() => comfyPage.canvasOps.getOffset())
      .not.toEqual(offsetBeforeLocate)
  })

  test('Should toggle grouped pack nodes from chevron and title', async ({
    comfyPage,
  }) => {
    await loadWorkflowAndOpenErrorsTab(
      comfyPage,
      'missing/missing_nodes_same_pack',
    )

    const missingNodeCard = comfyPage.page.getByTestId(
      TestIds.dialogs.missingNodeCard,
    )
    const packTitle = missingNodeCard.getByRole('button', {
      name: 'test-missing-node-pack',
    })
    const expandButton = missingNodeCard.getByTestId(
      TestIds.dialogs.missingNodePackExpand,
    )
    const firstNode = missingNodeCard.getByRole('button', {
      name: 'TEST_MISSING_PACK_NODE_A',
      exact: true,
    })
    const secondNode = missingNodeCard.getByRole('button', {
      name: 'TEST_MISSING_PACK_NODE_B',
      exact: true,
    })

    await expect(packTitle).toBeVisible()
    await expect(
      missingNodeCard.getByTestId(TestIds.dialogs.missingNodePackCount),
    ).toHaveText('2')
    await expect(firstNode).toBeHidden()
    await expect(secondNode).toBeHidden()

    await expandButton.click()
    await expect(firstNode).toBeVisible()
    await expect(secondNode).toBeVisible()

    await packTitle.click()
    await expect(firstNode).toBeHidden()
    await expect(secondNode).toBeHidden()

    await packTitle.click()
    await expect(firstNode).toBeVisible()
    await expect(secondNode).toBeVisible()
  })
})

test.describe(
  'Errors tab - Missing nodes after a legacy dialog opt-out',
  { tag: ['@ui', '@canvas'] },
  () => {
    test.use({
      initialSettings: {
        'Comfy.RightSidePanel.ShowErrorsTab': true,
        'Comfy.Workflow.ShowMissingNodesWarning': false,
      },
    })

    test('Should still show the missing node pack card', async ({
      comfyPage,
    }) => {
      test.info().annotations.push({
        type: 'regression',
        description:
          'A "do not show again" saved by the removed missing nodes dialog hid the new missing node warnings',
      })

      await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_nodes')

      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.missingNodeCard),
      ).toBeVisible()
    })
  },
)
