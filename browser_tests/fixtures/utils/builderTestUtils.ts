import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AppModeHelper } from '@e2e/fixtures/helpers/AppModeHelper'
import type { NodeReference } from '@e2e/fixtures/utils/litegraphUtils'

import { comfyExpect } from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'

interface BuilderSetupResult {
  inputNodeTitle: string
  widgetNames: string[]
}

type PrepareBuilderGraph = (
  ksampler: NodeReference,
) => Promise<BuilderSetupResult>

export async function setupBuilder(
  comfyPage: ComfyPage,
  prepareGraph?: PrepareBuilderGraph,
): Promise<void>
export async function setupBuilder(
  comfyPage: ComfyPage,
  prepareGraph: undefined,
  ksamplerWidgetNames: string[],
): Promise<void>
export async function setupBuilder(
  comfyPage: ComfyPage,
  prepareGraph?: PrepareBuilderGraph,
  widgetNames?: string[],
): Promise<void> {
  const { appMode } = comfyPage
  await comfyPage.workflow.loadWorkflow('default')

  const ksampler = await comfyPage.nodeOps.getNodeRefById('3')

  const { inputNodeTitle, widgetNames: inputWidgets } = prepareGraph
    ? await prepareGraph(ksampler)
    : { inputNodeTitle: 'KSampler', widgetNames: widgetNames ?? ['seed'] }

  await fitToViewInstant(comfyPage)
  await appMode.enterBuilder()
  await appMode.steps.goToInputs()

  for (const name of inputWidgets) {
    await appMode.select.selectInputWidget(inputNodeTitle, name)
  }

  await appMode.steps.goToOutputs()
  await appMode.select.selectOutputNode('Save Image')
}

export async function setupSubgraphBuilder(
  comfyPage: ComfyPage,
): Promise<void> {
  await setupBuilder(comfyPage, async (ksampler) => {
    await ksampler.click('title')
    await ksampler.convertToSubgraph()
    await comfyPage.nextFrame()

    return {
      inputNodeTitle: 'New Subgraph',
      widgetNames: ['seed'],
    }
  })
}

export async function builderSaveAs(
  appMode: AppModeHelper,
  workflowName: string,
  viewType: 'App' | 'Node graph' = 'App',
) {
  await appMode.footer.saveAsButton.click()
  await comfyExpect(appMode.saveAs.nameInput).toBeVisible()
  await appMode.saveAs.fillAndSave(workflowName, viewType)
  await comfyExpect(appMode.saveAs.successMessage).toBeVisible()
}

export async function openWorkflowFromSidebar(
  comfyPage: ComfyPage,
  name: string,
) {
  await comfyPage.workflow.loadWorkflow('default')
  await comfyPage.nextFrame()
  if (await comfyPage.menu.topbar.getWorkflowTab(name).count()) {
    await comfyPage.menu.topbar.closeWorkflowTab(name)
  }
  const { workflowsTab } = comfyPage.menu
  await workflowsTab.open()
  await workflowsTab.getPersistedItem(name).dblclick()
  await comfyPage.nextFrame()

  await expect
    .poll(() => comfyPage.workflow.getActiveWorkflowPath())
    .toContain(name)
}

export async function saveAndReopenInAppMode(
  comfyPage: ComfyPage,
  workflowName: string,
) {
  await comfyPage.menu.topbar.saveWorkflow(workflowName)
  await comfyPage.menu.topbar.closeWorkflowTab(workflowName)

  const { workflowsTab } = comfyPage.menu
  await workflowsTab.open()
  await workflowsTab.getPersistedItem(workflowName).dblclick()
  await comfyPage.nextFrame()

  await comfyPage.appMode.toggleAppMode()
}

export async function saveCloseAndReopenInBuilder(
  comfyPage: ComfyPage,
  appMode: AppModeHelper,
  workflowName: string,
) {
  await appMode.steps.goToPreview()
  await builderSaveAs(appMode, workflowName)
  await appMode.saveAs.closeButton.click()
  await expect(appMode.saveAs.successDialog).toBeHidden()

  await appMode.footer.exitBuilder()
  await openWorkflowFromSidebar(comfyPage, workflowName)
  await appMode.enterBuilder()
  await appMode.steps.goToInputs()
}
