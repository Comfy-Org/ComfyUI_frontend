import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import type { NodeError } from '@comfyorg/api-client/types'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import {
  interceptClipboardWrite,
  getClipboardText,
} from '@e2e/fixtures/utils/clipboardSpy'
import {
  cleanupFakeModel,
  loadWorkflowAndOpenErrorsTab,
  openErrorsTab,
} from '@e2e/fixtures/helpers/ErrorsTabHelper'

const FAKE_MODEL_NAME = 'fake_model.safetensors'
const GATED_MODEL_REPO_URL = 'https://huggingface.co/comfy-e2e/gated-test'

function getModelLabel(group: Locator, modelName: string = FAKE_MODEL_NAME) {
  return group.getByRole('button', { name: modelName, exact: true })
}

async function expectReferenceBadge(group: Locator, count: number) {
  await expect(
    group.getByTestId(TestIds.dialogs.missingModelReferenceCount),
  ).toHaveText(String(count))
}

test.describe('Errors tab - Missing models', { tag: '@ui' }, () => {
  test.use({ initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true } })

  test.beforeEach(async ({ comfyPage }) => {
    await cleanupFakeModel(comfyPage)
  })

  test('Should show missing models group in errors tab', async ({
    comfyPage,
  }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')

    const missingModelsGroup = comfyPage.page.getByTestId(
      TestIds.dialogs.missingModelsGroup,
    )
    await expect(missingModelsGroup).toBeVisible()
    await expect(
      missingModelsGroup.getByTestId(TestIds.dialogs.errorGroupDisplayMessage),
    ).toHaveText(/\S/)
  })

  test('Should display model name and metadata', async ({ comfyPage }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')

    const modelsGroup = comfyPage.page.getByTestId(
      TestIds.dialogs.missingModelsGroup,
    )
    await expect(getModelLabel(modelsGroup)).toBeVisible()
    await expect(modelsGroup.getByText('checkpoints')).toBeVisible()
  })

  test('Should expand model row to show referencing nodes', async ({
    comfyPage,
  }) => {
    await loadWorkflowAndOpenErrorsTab(
      comfyPage,
      'missing/missing_models_with_nodes',
    )

    const modelsGroup = comfyPage.page.getByTestId(
      TestIds.dialogs.missingModelsGroup,
    )
    const expandButton = modelsGroup.getByTestId(
      TestIds.dialogs.missingModelExpand,
    )
    await expect(expandButton.first()).toBeVisible()
    await expectReferenceBadge(modelsGroup, 2)
    await expandButton.first().click()

    await expect(
      modelsGroup.getByTestId(TestIds.dialogs.missingModelLocate),
    ).toHaveCount(2)
  })

  test.describe('Locate with the camera away from the node', () => {
    test.beforeEach(async ({ comfyPage }) => {
      await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
      await comfyPage.page.evaluate(() => {
        window.app!.canvas.ds.offset = [-2000, -1500]
        window.app!.canvas.setDirty(true, true)
      })
      await comfyPage.nextFrame()
    })

    test(
      'Locate centres the referencing node in the canvas',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        const node = comfyPage.vueNodes.getNodeLocator('1')
        const sidePanel = comfyPage.page.locator('#last-side-panel')
        const framing = async () => {
          const canvasBox = await comfyPage.canvas.boundingBox()
          const panelBox = await sidePanel.boundingBox()
          const nodeBox = await node.boundingBox()
          if (!canvasBox || !panelBox || !nodeBox)
            return { centred: false, fits: false }
          const distance = Math.hypot(
            nodeBox.x + nodeBox.width / 2 - (canvasBox.x + panelBox.x) / 2,
            nodeBox.y +
              nodeBox.height / 2 -
              (canvasBox.y + canvasBox.height / 2),
          )
          return {
            centred: distance < 2,
            fits:
              nodeBox.width < panelBox.x - canvasBox.x &&
              nodeBox.height < canvasBox.height,
          }
        }
        expect((await framing()).centred).toBe(false)

        await comfyPage.page
          .getByTestId(TestIds.dialogs.missingModelsGroup)
          .getByTestId(TestIds.dialogs.missingModelLocate)
          .click()

        await expect.poll(framing).toEqual({ centred: true, fits: true })
      },
    )
  })

  test.describe('Validation absorption', () => {
    test.use({
      initialSettings: {
        'Comfy.RightSidePanel.ShowErrorsTab': true,
        'Comfy.Workflow.WorkflowTabsPosition': 'Sidebar',
      },
    })

    test.beforeEach(async ({ comfyPage }) => {
      await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
      const nodeErrors = {
        '1': {
          class_type: 'CheckpointLoaderSimple',
          dependent_outputs: [],
          errors: [
            {
              type: 'value_not_in_list',
              message: 'Value not in list',
              details: '',
              extra_info: {
                input_name: 'ckpt_name',
                received_value: FAKE_MODEL_NAME,
              },
            },
          ],
        },
      } satisfies Record<string, NodeError>
      await new ExecutionHelper(comfyPage).mockValidationFailure(nodeErrors)
    })

    test('Should keep an absorbed missing-model validation failure amber across workflow switches', async ({
      comfyPage,
    }) => {
      await comfyPage.command.executeCommand('Comfy.QueuePrompt')
      const errorOverlay = comfyPage.page.getByTestId(
        TestIds.dialogs.errorOverlay,
      )
      await expect(errorOverlay).toBeVisible()
      await errorOverlay
        .getByTestId(TestIds.dialogs.errorOverlaySeeErrors)
        .click()

      await expect(
        comfyPage.page.locator('section[data-testid^="error-group-"]'),
      ).toHaveCount(1)
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.missingModelsGroup),
      ).toBeVisible()
      await expect(
        comfyPage.page
          .getByTestId(TestIds.dialogs.missingModelsGroup)
          .getByTestId(TestIds.propertiesPanel.blockedLastRunIndicator),
      ).toBeVisible()
      const hero = comfyPage.page.getByTestId(
        TestIds.propertiesPanel.errorsSummaryHero,
      )
      await expect(hero).toContainText('Setup required')
      await expect(
        comfyPage.page.getByTestId(
          TestIds.propertiesPanel.errorsSummaryFilters,
        ),
        'fully absorbed run has one severity, so no filter chips render',
      ).toBeHidden()
      await expect(
        comfyPage.page
          .getByTestId(TestIds.propertiesPanel.errorsTab)
          .getByTestId(TestIds.propertiesPanel.tabIcon),
      ).toHaveAccessibleName('Setup required')

      await comfyPage.menu.workflowsTab.open()
      await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.missingModelsGroup),
      ).toBeHidden()

      await comfyPage.menu.workflowsTab.open()
      await comfyPage.menu.workflowsTab.switchToWorkflow('missing_models')
      await openErrorsTab(comfyPage)

      await expect(
        comfyPage.page.locator('section[data-testid^="error-group-"]'),
      ).toHaveCount(1)
      await expect(
        comfyPage.page
          .getByTestId(TestIds.dialogs.missingModelsGroup)
          .getByTestId(TestIds.propertiesPanel.blockedLastRunIndicator),
      ).toBeVisible()
      await expect(hero).toContainText('Setup required')
    })
  })

  test('Should copy model URL to clipboard', async ({ comfyPage }) => {
    await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
    await interceptClipboardWrite(comfyPage.page)

    const copyButton = comfyPage.page.getByRole('button', {
      name: 'Copy URL',
    })
    await expect(copyButton.first()).toBeVisible()
    await copyButton.first().dispatchEvent('click')

    const copiedText = await getClipboardText(comfyPage.page)
    expect(copiedText).toContain('/api/devtools/')
  })

  test.describe('OSS-specific', { tag: '@oss' }, () => {
    test('Should show Copy URL button for non-asset models', async ({
      comfyPage,
    }) => {
      await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')

      const copyUrlButton = comfyPage.page.getByRole('button', {
        name: 'Copy URL',
      })
      await expect(copyUrlButton.first()).toBeVisible()
    })

    test('Should probe and show Download for the devtools model fixture', async ({
      comfyPage,
    }) => {
      await Promise.all([
        comfyPage.page.waitForResponse(
          (response) =>
            response.request().method() === 'HEAD' &&
            response.url() ===
              'http://localhost:8188/api/devtools/fake_model.safetensors' &&
            response.ok(),
        ),
        loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models'),
      ])

      const downloadButton = comfyPage.page.getByTestId(
        TestIds.dialogs.missingModelDownload,
      )
      await expect(downloadButton.first()).toBeVisible()
      await expect(downloadButton.first()).toHaveText('Download')
    })

    test('Should render Download all and Refresh actions for one downloadable model', async ({
      comfyPage,
    }) => {
      await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')

      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.missingModelActions),
      ).toBeVisible()
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.missingModelDownloadAll),
      ).toBeVisible()
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.missingModelRefresh),
      ).toBeVisible()
    })

    test('Should clear resolved missing model when Refresh is clicked', async ({
      comfyPage,
    }) => {
      await loadWorkflowAndOpenErrorsTab(comfyPage, 'missing/missing_models')
      await comfyPage.page.route(/\/object_info$/, async (route) => {
        const response = await route.fetch()
        const objectInfo = await response.json()
        const ckptName =
          objectInfo.CheckpointLoaderSimple.input.required.ckpt_name
        ckptName[0] = [...ckptName[0], FAKE_MODEL_NAME]
        await route.fulfill({ response, json: objectInfo })
      })

      const objectInfoResponse = comfyPage.page.waitForResponse((response) => {
        const url = new URL(response.url())
        return url.pathname.endsWith('/object_info') && response.ok()
      })
      const refreshButton = comfyPage.page.getByTestId(
        TestIds.dialogs.missingModelRefresh,
      )

      await Promise.all([objectInfoResponse, refreshButton.click()])
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.missingModelsGroup),
      ).toBeHidden()
    })

    test.describe('Gated Hugging Face model', { tag: '@ui' }, () => {
      test.beforeEach(async ({ comfyPage }) => {
        await comfyPage.page
          .context()
          .route('https://huggingface.co/**', async (route) => {
            if (route.request().method() === 'HEAD') {
              return route.fulfill({
                status: 403,
                headers: {
                  'Access-Control-Allow-Origin': '*',
                  'Access-Control-Expose-Headers': 'X-Error-Code',
                  'X-Error-Code': 'GatedRepo',
                },
              })
            }

            return route.fulfill({
              status: 200,
              contentType: 'text/html',
              body: '<html><body>stub repo page</body></html>',
            })
          })
        await loadWorkflowAndOpenErrorsTab(
          comfyPage,
          'missing/missing_models_gated',
        )
      })

      test('Should classify a 403 model as gated', async ({ comfyPage }) => {
        await expect(
          comfyPage.page.getByTestId(TestIds.dialogs.missingModelGatedAccess),
        ).toBeVisible()
        await expect(
          comfyPage.page.getByTestId(TestIds.dialogs.missingModelGatedHint),
        ).toBeVisible()
      })

      test('Should keep Download available for a gated model', async ({
        comfyPage,
      }) => {
        await expect(
          comfyPage.page.getByTestId(TestIds.dialogs.missingModelGatedAccess),
        ).toBeVisible()

        const downloadButton = comfyPage.page.getByTestId(
          TestIds.dialogs.missingModelDownload,
        )

        await expect(downloadButton).toBeVisible()
        await expect(downloadButton).toBeEnabled()
        await expect(downloadButton).toHaveText('Download')
      })

      test('Should open the gated repository with the browser fallback', async ({
        comfyPage,
      }) => {
        const pagePromise = comfyPage.page.context().waitForEvent('page')
        await comfyPage.page
          .getByTestId(TestIds.dialogs.missingModelGatedAccess)
          .click()
        const accessPage = await pagePromise

        await expect(accessPage).toHaveURL(GATED_MODEL_REPO_URL)
      })
    })
  })
})
