import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentAttachedWorkflowImportTest as test } from '@e2e/tests/agent/agentAttachedWorkflowImportFixture'

test(
  'imports an attached workflow into the Agent result without replacing the active canvas',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  async ({ attachedWorkflowImport }) => {
    const {
      activeCanvasNode,
      agentPanel,
      attachedSourceNode,
      attachmentName,
      expectedRequest,
      importedName,
      importedResultNode,
      topbar,
      userRequest,
    } = attachedWorkflowImport

    await attachedWorkflowImport.attachWorkflow()
    await expect(agentPanel.attachmentChip(attachmentName)).toBeVisible()
    await attachedWorkflowImport.sendTurn()

    await expect(agentPanel.userMessageBubbles).toHaveText([userRequest])
    await expect(agentPanel.stopButton).toBeVisible()
    expect(await attachedWorkflowImport.postedTurn()).toMatchObject(
      expectedRequest,
    )
    await expect(activeCanvasNode).toBeVisible()
    await expect(attachedSourceNode).toHaveCount(0)
    await expect(importedResultNode).toHaveCount(0)
    await expect(topbar.getActiveTab()).toContainText('Unsaved Workflow')

    await attachedWorkflowImport.openImportedResult()

    await expect(importedResultNode).toBeVisible()
    await expect(attachedSourceNode).toHaveCount(0)
    await expect(topbar.getActiveTab()).toContainText(importedName)
    await expect(topbar.tabs).toHaveCount(2)
    await expect(activeCanvasNode).toHaveCount(0)

    await topbar.getTab(0).click()
    await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
    await expect(activeCanvasNode).toBeVisible()
    await expect(importedResultNode).toHaveCount(0)

    await topbar.getTab(1).click()
    await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
    await expect(importedResultNode).toBeVisible()
    await expect(activeCanvasNode).toHaveCount(0)
  },
)

test(
  'opens an imported result in the background without changing the selected workflow',
  {
    tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/24854',
    },
  },
  async ({ attachedWorkflowImport }) => {
    const { activeCanvasNode, importedResultNode, topbar } =
      attachedWorkflowImport
    await topbar.openBlankTabAndReturn()

    const accept = attachedWorkflowImport.holdTurnAcceptance()
    try {
      await attachedWorkflowImport.attachWorkflow()
      await attachedWorkflowImport.sendTurn()
      await attachedWorkflowImport.postedTurn()
      await topbar.getTab(1).click()
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
    } finally {
      accept()
    }

    await expect(
      topbar.getTab(2).getByRole('img', {
        name: enMessages.g.agentWorking,
        exact: true,
      }),
    ).toBeVisible()
    await expect(topbar.tabs).toHaveCount(3)
    await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
    await expect(importedResultNode).toHaveCount(0)

    await topbar.getTab(2).click()
    await expect(topbar.getTab(2).and(topbar.getActiveTab())).toBeVisible()
    await expect(importedResultNode).toBeVisible()
    await expect(activeCanvasNode).toHaveCount(0)

    await topbar.getTab(0).click()
    await expect(activeCanvasNode).toBeVisible()
    await expect(importedResultNode).toHaveCount(0)
  },
)
