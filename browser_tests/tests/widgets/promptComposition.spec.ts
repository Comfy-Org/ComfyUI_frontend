import { expect } from '@playwright/test'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.describe('Prompt composition', { tag: ['@widget', '@vue-nodes'] }, () => {
  test('repairs a missing reference and removes its unused variable without losing edits', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: { widgets_values: ['{"text":"[[Brand]] cup","variables":[]}'] }
      }
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const dialog = comfyPage.page.getByRole('dialog')

    await test.step('Create the missing Brand variable in Expand', async () => {
      await node.getByRole('button', { name: 'Expand', exact: true }).click()
      await dialog
        .getByRole('button', { name: 'Create variable Brand' })
        .click()
      await expect(
        dialog.getByRole('textbox', { name: 'Brand value' })
      ).toBeFocused()
      await dialog.getByRole('textbox', { name: 'Brand value' }).fill('cobalt')
      await expect(dialog.getByText('[[Brand]]', { exact: true })).toBeVisible()
      await expect(
        dialog.getByRole('button', { name: 'Remove variable' })
      ).toBeDisabled()
    })

    await test.step('Remove an unused variable while keeping the new prompt', async () => {
      await dialog
        .getByRole('textbox', { name: 'Prompt', exact: true })
        .fill('A plain vase')
      await dialog.getByRole('button', { name: 'Insert again' }).hover()
      await dialog.getByRole('button', { name: 'Remove variable' }).click()
      await expect(
        dialog.getByRole('region', { name: 'Local variables' })
      ).toHaveCount(0)
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt', exact: true })
      ).toHaveValue('A plain vase')
    })

    await test.step('Undo removal and return to the same node document', async () => {
      await dialog.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect(
        dialog.getByRole('textbox', { name: 'Brand value' })
      ).toHaveValue('cobalt')
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt', exact: true })
      ).toHaveValue('A plain vase')
      await dialog.getByRole('button', { name: 'Close editor' }).click()
      await expect(
        node.getByRole('textbox', { name: 'Brand value' })
      ).toHaveValue('cobalt')
    })
  })

  test('recovers an invalid document in Expand and dismisses with Escape', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: { 1: { widgets_values: ['broken'] } }
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const dialog = comfyPage.page.getByRole('dialog')

    await test.step('Repair the saved document and open Expand', async () => {
      await node
        .getByRole('textbox', { name: 'Prompt document JSON' })
        .fill('{"text":"[[absent]]","variables":[]}')
      await node.getByRole('button', { name: 'Expand', exact: true }).click()
      await expect(dialog.getByText('Missing local variable')).toBeVisible()
    })

    await test.step('Undo the repair without losing the recovery editor', async () => {
      await dialog.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt document JSON' })
      ).toHaveValue('broken')
      await dialog
        .getByRole('textbox', { name: 'Prompt document JSON' })
        .press('ControlOrMeta+Shift+z')
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt', exact: true })
      ).toHaveValue('[[absent]]')
    })

    await test.step('Press Escape to return to the node', async () => {
      await dialog
        .getByRole('textbox', { name: 'Prompt', exact: true })
        .press('Escape')
      await expect(dialog).toBeHidden()
      await expect(
        node.getByRole('textbox', { name: 'Prompt', exact: true })
      ).toHaveValue('[[absent]]')
    })
  })

  test('edits local variables across the node and expanded editor', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition')
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const prompt = node.getByRole('textbox', { name: 'Prompt', exact: true })
    const dialog = comfyPage.page.getByRole('dialog')

    await test.step('Convert a phrase and undo it as one action', async () => {
      await prompt.fill('A ceramic cup')
      await prompt.press('ControlOrMeta+a')
      await node.getByRole('button', { name: 'Make variable' }).click()
      await expect(
        node.getByRole('textbox', { name: 'Subject value' })
      ).toHaveValue('A ceramic cup')
      await node.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect(prompt).toHaveValue('A ceramic cup')
      await expect(
        node.getByRole('region', { name: 'Local variables' })
      ).toHaveCount(0)
      await node.getByRole('button', { name: 'Redo', exact: true }).click()
      await expect(prompt).toHaveValue('[[variable_1]]')
    })

    await test.step('Edit in Expand and return to the same node document', async () => {
      await node.getByRole('button', { name: 'Expand', exact: true }).click()
      await dialog
        .getByRole('textbox', { name: 'Subject value' })
        .fill('A cobalt teapot')
      await dialog.getByRole('button', { name: 'Resolved text' }).click()
      await expect(
        dialog
          .getByRole('region', { name: 'Resolved text' })
          .getByText('A cobalt teapot', { exact: true })
      ).toBeVisible()
      await dialog.getByRole('button', { name: 'Close editor' }).click()
      await expect(
        node.getByRole('textbox', { name: 'Subject value' })
      ).toHaveValue('A cobalt teapot')
    })

    await test.step('Reload the workflow with its local values intact', async () => {
      const workflow = await comfyPage.page.evaluate(() =>
        window.app!.graph.serialize()
      )
      await comfyPage.workflow.loadGraphData(zComfyWorkflow.parse(workflow))
      await expect(prompt).toHaveValue('[[variable_1]]')
      await expect(
        node.getByRole('textbox', { name: 'Subject value' })
      ).toHaveValue('A cobalt teapot')
    })
  })
})
