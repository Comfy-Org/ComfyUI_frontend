import { expect } from '@playwright/test'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

test.describe('Prompt composition', { tag: ['@widget', '@vue-nodes'] }, () => {
  test('keeps all reference suggestions reachable in a compact dialog', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: {
          widgets_values: [
            JSON.stringify({
              text: '',
              referenceFormat: 'minimax-h3',
              variables: [],
            }),
          ],
        },
      },
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    await node.getByRole('button', { name: 'Expand', exact: true }).click()
    const dialog = comfyPage.page.getByRole('dialog')
    const prompt = dialog.getByRole('textbox', { name: 'Prompt', exact: true })

    await test.step('Open media suggestions without expanding a variable', async () => {
      await prompt.pressSequentially('<Pi')
      await expect(dialog.getByRole('option')).toHaveCount(8)
      await expect(async () => {
        const popup = await dialog.getByRole('listbox').boundingBox()
        const bounds = await dialog.boundingBox()
        expect(popup!.y).toBeGreaterThanOrEqual(bounds!.y)
        expect(popup!.y + popup!.height).toBeLessThanOrEqual(
          bounds!.y + bounds!.height,
        )
      }).toPass({ timeout: 5000 })
    })

    await test.step('Navigate to the last suggestion and accept it with the pointer', async () => {
      await prompt.press('ArrowUp')
      const last = dialog.getByRole('option', {
        name: '<Picture 8> Image reference',
        exact: true,
      })
      await expect(last).toHaveAttribute('aria-selected', 'true')
      await last.click()
      await expect(prompt).toHaveValue('<Picture 8>')
    })
  })

  test('completes local references by label and replaces a whole reference in Expand', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: {
          widgets_values: [
            JSON.stringify({
              text: 'A ',
              variables: [
                { id: 'subject_id', label: 'Subject', value: 'cobalt teapot' },
              ],
            }),
          ],
        },
      },
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const prompt = node.getByRole('textbox', { name: 'Prompt', exact: true })
    const dialog = comfyPage.page.getByRole('dialog')

    await test.step('Type a reference by its label on the node', async () => {
      await prompt.press('End')
      await prompt.pressSequentially('[[Sub')
      await expect(
        comfyPage.page.getByRole('option', {
          name: 'Subject [[subject_id]]',
          exact: true,
        }),
      ).toBeVisible()
      await prompt.press('Enter')
      await expect(prompt).toHaveValue('A [[subject_id]]')
      await prompt.press('ControlOrMeta+z')
      await expect(prompt).toHaveValue('A [[Sub')
      await prompt.press('ControlOrMeta+Shift+z')
      await expect(prompt).toHaveValue('A [[subject_id]]')
    })

    await test.step('Replace a reference from inside without leaving a duplicate suffix', async () => {
      await node.getByRole('button', { name: 'Expand', exact: true }).click()
      const editor = dialog.getByRole('textbox', {
        name: 'Prompt',
        exact: true,
      })
      await editor.fill('A [[Submarine]] beside a cup')
      await editor.press('Home')
      await editor.press('ArrowRight')
      await editor.press('ArrowRight')
      await editor.press('ArrowRight')
      await editor.press('Escape')
      await expect(dialog).toBeVisible()
      await expect(comfyPage.page.getByRole('listbox')).toHaveCount(0)
      await editor.press('ArrowLeft')
      await editor.press('ArrowRight')
      await comfyPage.page
        .getByRole('option', { name: 'Subject [[subject_id]]', exact: true })
        .click()
      await expect(editor).toHaveValue('A [[subject_id]] beside a cup')
      await dialog.getByRole('button', { name: 'Resolved text' }).click()
      const resolvedText = dialog
        .getByRole('region', { name: 'Resolved text' })
        .getByText('A cobalt teapot beside a cup', { exact: true })
      await resolvedText.evaluate((element) =>
        element.scrollIntoView({ block: 'center' }),
      )
      await expect(resolvedText).toBeInViewport()
      await resolvedText.hover()
      await dialog.getByRole('button', { name: 'Close editor' }).click()
      await expect(prompt).toHaveValue('A [[subject_id]] beside a cup')
    })
  })

  test('repairs a missing reference and removes its unused variable without losing edits', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: { widgets_values: ['{"text":"[[Brand]] cup","variables":[]}'] },
      },
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const dialog = comfyPage.page.getByRole('dialog')

    await test.step('Create the missing Brand variable in Expand', async () => {
      await node.getByRole('button', { name: 'Expand', exact: true }).click()
      await dialog
        .getByRole('button', { name: 'Create variable Brand' })
        .click()
      await expect(
        dialog.getByRole('textbox', { name: 'Brand value' }),
      ).toBeFocused()
      await dialog.getByRole('textbox', { name: 'Brand value' }).fill('cobalt')
      await dialog.getByRole('button', { name: 'Brand actions' }).click()
      await expect(
        comfyPage.page.getByRole('menuitem', { name: 'Remove variable' }),
      ).toHaveAttribute('aria-disabled', 'true')
      await comfyPage.page.keyboard.press('Escape')
    })

    await test.step('Remove an unused variable while keeping the new prompt', async () => {
      await dialog
        .getByRole('textbox', { name: 'Prompt', exact: true })
        .fill('A plain vase')
      await dialog.getByRole('button', { name: 'Brand actions' }).click()
      await comfyPage.page
        .getByRole('menuitem', { name: 'Remove variable' })
        .click()
      await expect(
        dialog.getByRole('region', { name: 'Local variables' }),
      ).toHaveCount(0)
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt', exact: true }),
      ).toHaveValue('A plain vase')
    })

    await test.step('Undo removal and return to the same node document', async () => {
      await dialog
        .getByRole('textbox', { name: 'Prompt', exact: true })
        .press('ControlOrMeta+z')
      await expect(
        dialog.getByRole('textbox', { name: 'Brand value' }),
      ).toHaveValue('cobalt')
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt', exact: true }),
      ).toHaveValue('A plain vase')
      await dialog.getByRole('button', { name: 'Close editor' }).click()
      await node.getByRole('button', { name: 'Brand', exact: true }).click()
      await expect(
        node.getByRole('textbox', { name: 'Brand value' }),
      ).toHaveValue('cobalt')
    })
  })

  test('keeps local references whole while editing around them', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: {
          widgets_values: [
            JSON.stringify({
              text: 'A [[color]] cup',
              variables: [
                { id: 'color', label: 'Color', value: 'red' },
                { id: 'shade', label: 'Shade', value: 'blue' },
              ],
            }),
          ],
        },
      },
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const prompt = node.getByRole('textbox', { name: 'Prompt', exact: true })
    const selection = () =>
      prompt.evaluate((element: HTMLTextAreaElement) => [
        element.selectionStart,
        element.selectionEnd,
      ])

    await test.step('Move the caret into a reference to select it whole', async () => {
      await prompt.focus()
      await prompt.press('Home')
      await prompt.press('ArrowRight')
      await prompt.press('ArrowRight')
      await prompt.press('ArrowRight')
      await expect.poll(selection).toEqual([2, 11])
      await expect(
        comfyPage.page.getByRole('option', { name: /^Color/ }),
      ).toHaveAttribute('aria-selected', 'true')
    })

    await test.step('Swap the reference for another variable', async () => {
      await comfyPage.page.getByRole('option', { name: /^Shade/ }).click()
      await expect(prompt).toHaveValue('A [[shade]] cup')
    })

    await test.step('Delete the reference whole with one Backspace', async () => {
      await prompt.press('End')
      await prompt.press('ArrowLeft')
      await prompt.press('ArrowLeft')
      await prompt.press('ArrowLeft')
      await prompt.press('ArrowLeft')
      await prompt.press('Backspace')
      await expect(prompt).toHaveValue('A  cup')
      await prompt.press('ControlOrMeta+z')
      await expect(prompt).toHaveValue('A [[shade]] cup')
    })
  })

  test('recovers an invalid document in Expand and dismisses with Escape', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: { 1: { widgets_values: ['broken'] } },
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
      await dialog
        .getByRole('textbox', { name: 'Prompt', exact: true })
        .press('ControlOrMeta+z')
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt document JSON' }),
      ).toHaveValue('broken')
      await dialog
        .getByRole('textbox', { name: 'Prompt document JSON' })
        .press('ControlOrMeta+Shift+z')
      await expect(
        dialog.getByRole('textbox', { name: 'Prompt', exact: true }),
      ).toHaveValue('[[absent]]')
    })

    await test.step('Press Escape to return to the node', async () => {
      await dialog
        .getByRole('textbox', { name: 'Prompt', exact: true })
        .press('Escape')
      await expect(dialog).toBeHidden()
      await expect(
        node.getByRole('textbox', { name: 'Prompt', exact: true }),
      ).toHaveValue('[[absent]]')
    })
  })

  test('edits local variables across the node and expanded editor', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition')
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const prompt = node.getByRole('textbox', { name: 'Prompt', exact: true })
    const dialog = comfyPage.page.getByRole('dialog')

    await test.step('Convert a phrase and undo it as one action', async () => {
      await prompt.fill('A ceramic cup')
      await prompt.press('ControlOrMeta+a')
      await node.getByRole('button', { name: 'Add variable' }).click()
      await expect(
        node.getByRole('textbox', { name: 'Variable 1 value' }),
      ).toHaveValue('A ceramic cup')
      await prompt.press('ControlOrMeta+z')
      await expect(prompt).toHaveValue('A ceramic cup')
      await expect(
        node.getByRole('region', { name: 'Local variables' }),
      ).toHaveCount(0)
      await prompt.press('ControlOrMeta+Shift+z')
      await expect(prompt).toHaveValue('[[variable_1]]')
    })

    await test.step('Edit in Expand and return to the same node document', async () => {
      await node.getByRole('button', { name: 'Expand', exact: true }).click()
      await dialog
        .getByRole('button', { name: 'Variable 1', exact: true })
        .click()
      await dialog
        .getByRole('textbox', { name: 'Variable 1 value' })
        .fill('A cobalt teapot')
      await dialog.getByRole('button', { name: 'Resolved text' }).click()
      const resolvedText = dialog
        .getByRole('region', { name: 'Resolved text' })
        .getByText('A cobalt teapot', { exact: true })
      await resolvedText.evaluate((element) =>
        element.scrollIntoView({ block: 'center' }),
      )
      await expect(resolvedText).toBeInViewport()
      await resolvedText.hover()
      await dialog.getByRole('button', { name: 'Close editor' }).click()
      await expect(
        node.getByRole('textbox', { name: 'Variable 1 value' }),
      ).toHaveValue('A cobalt teapot')
    })

    await test.step('Reload the workflow with its local values intact', async () => {
      const workflow = await comfyPage.page.evaluate(() =>
        window.app!.graph.serialize(),
      )
      await comfyPage.workflow.loadGraphData(zComfyWorkflow.parse(workflow))
      await expect(prompt).toHaveValue('[[variable_1]]')
      await node
        .getByRole('button', { name: 'Variable 1', exact: true })
        .click()
      await expect(
        node.getByRole('textbox', { name: 'Variable 1 value' }),
      ).toHaveValue('A cobalt teapot')
    })
  })

  test('expands a batch variable into one prompt per line', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: {
          widgets_values: [
            JSON.stringify({
              text: '[[who]] in the [[where]]',
              variables: [
                { id: 'who', label: 'Who', value: 'a knight' },
                { id: 'where', label: 'Where', value: 'forest' },
              ],
            }),
          ],
        },
      },
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const dialog = comfyPage.page.getByRole('dialog')
    await node.getByRole('button', { name: 'Expand', exact: true }).click()

    await test.step('Turn both variables into lists', async () => {
      await expect(dialog.getByRole('textbox', { name: 'Label' })).toHaveCount(
        0,
      )
      await dialog.getByRole('button', { name: 'Who', exact: true }).click()
      await dialog.getByRole('combobox', { name: 'Batch for Who' }).click()
      await comfyPage.page
        .getByRole('option', { name: 'Each line, hold last' })
        .click()
      await dialog
        .getByRole('textbox', { name: 'Who values, one per line' })
        .fill('a knight\na witch\na bard')
      await dialog.getByRole('button', { name: 'Where', exact: true }).click()
      await expect(
        dialog.getByRole('textbox', { name: 'Who values, one per line' }),
      ).toHaveCount(0)
      await dialog.getByRole('combobox', { name: 'Batch for Where' }).click()
      await comfyPage.page
        .getByRole('option', { name: 'Each line, cycle' })
        .click()
      await dialog
        .getByRole('textbox', { name: 'Where values, one per line' })
        .fill('forest\ncity')
    })

    await test.step('Preview one prompt per line of the longest list', async () => {
      await dialog.getByRole('button', { name: 'Resolved text' }).click()
      const list = dialog.getByRole('list', { name: '3 prompts' })
      const prompts = list.getByRole('listitem')
      await prompts.last().scrollIntoViewIfNeeded()
      await expect(prompts.last()).toBeInViewport()
      await expect(prompts).toHaveText([
        'a knight in the forest',
        'a witch in the city',
        'a bard in the forest',
      ])
      await prompts.last().hover()
    })

    await test.step('Reload the workflow with its batch policies intact', async () => {
      await dialog.getByRole('button', { name: 'Close editor' }).click()
      const workflow = await comfyPage.page.evaluate(() =>
        window.app!.graph.serialize(),
      )
      await comfyPage.workflow.loadGraphData(zComfyWorkflow.parse(workflow))
      await node.getByRole('button', { name: 'Where', exact: true }).click()
      await expect(
        node.getByRole('combobox', { name: 'Batch for Where' }),
      ).toHaveText('Each line, cycle')
    })
  })

  test('saves a variable to the library and reuses it in another prompt', async ({
    comfyPage,
  }) => {
    const libraryFile = 'prompt-composition/library.json'
    await comfyPage.page.evaluate(async (path) => {
      await window.app!.api.storeUserData(
        path,
        { entries: [] },
        { overwrite: true, stringify: true, throwOnError: true },
      )
    }, libraryFile)
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: {
          widgets_values: [
            JSON.stringify({
              text: '[[hero]] at dawn',
              variables: [
                { id: 'hero', label: 'Hero', value: 'a cobalt knight' },
              ],
            }),
          ],
        },
      },
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const prompt = node.getByRole('textbox', { name: 'Prompt', exact: true })

    await test.step('Save the variable under its label', async () => {
      await node.getByRole('button', { name: 'Hero', exact: true }).click()
      await node.getByRole('button', { name: 'Hero actions' }).click()
      await comfyPage.page
        .getByRole('menuitem', { name: 'Save to library' })
        .click()
      await expect
        .poll(() =>
          comfyPage.page.evaluate(async (path) => {
            const response = await window.app!.api.getUserData(path)
            return response.json()
          }, libraryFile),
        )
        .toEqual({ entries: [{ name: 'Hero', value: 'a cobalt knight' }] })
    })

    await test.step('Reload and insert the saved variable with @', async () => {
      await comfyPage.page.reload()
      await comfyPage.page.waitForFunction(() => !!window.app)
      await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
        nodes: {
          1: {
            widgets_values: [JSON.stringify({ text: 'A ', variables: [] })],
          },
        },
      })
      await prompt.press('End')
      await prompt.pressSequentially('@he')
      await comfyPage.page
        .getByRole('option', { name: 'Hero Saved variable' })
        .click()
      await expect(prompt).toHaveValue('A [[Hero]]')
      await node.getByRole('button', { name: 'Hero', exact: true }).click()
      await expect(
        node.getByRole('textbox', { name: 'Hero value' }),
      ).toHaveValue('a cobalt knight')
    })

    const readLibrary = () =>
      comfyPage.page.evaluate(async (path) => {
        const response = await window.app!.api.getUserData(path)
        return response.json()
      }, libraryFile)
    const openEntry = async (name: RegExp) => {
      await node.getByRole('button', { name: 'Saved variables' }).click()
      await comfyPage.page.getByRole('menuitem', { name }).hover()
    }

    await test.step('Rename the saved variable from the chip row', async () => {
      await openEntry(/^Hero/)
      await comfyPage.page.getByRole('menuitem', { name: 'Rename' }).click()
      await comfyPage.nodeOps.fillPromptDialog('Lead hero')
      await expect
        .poll(readLibrary)
        .toEqual({ entries: [{ name: 'Lead_hero', value: 'a cobalt knight' }] })
    })

    await test.step('Delete it, keeping the copy in this prompt', async () => {
      await openEntry(/^Lead_hero/)
      await comfyPage.page.getByRole('menuitem', { name: 'Delete' }).click()
      await comfyPage.confirmDialog.click('delete')
      await expect.poll(readLibrary).toEqual({ entries: [] })
      await expect(
        node.getByRole('textbox', { name: 'Hero value' }),
      ).toHaveValue('a cobalt knight')
    })
  })

  test('fills references from a connected text input', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition_wired')
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const prompt = node.getByRole('textbox', { name: 'Prompt', exact: true })

    await test.step('Treat the connected input as a defined reference', async () => {
      await expect(
        node
          .getByLabel('References in this prompt')
          .getByText('Character', { exact: true }),
      ).toBeVisible()
      await expect(
        node.locator('[data-token-issue="missingVariable"]'),
      ).toHaveCount(0)
    })

    await test.step('Hover the reference to see its upstream node', async () => {
      const box = await prompt.boundingBox()
      await comfyPage.page.mouse.move(box!.x + 30, box!.y + 14)
      await expect(
        comfyPage.page.getByRole('tooltip', { name: 'Connected to Character' }),
      ).toBeVisible()
    })

    await test.step('Complete the connected input by its node title', async () => {
      await prompt.press('End')
      await prompt.pressSequentially(' and [[te')
      await comfyPage.page
        .getByRole('option', {
          name: 'Character Connected input',
          exact: true,
        })
        .click()
      await expect(prompt).toHaveValue(
        '[[text_0]] holding a cup and [[text_0]]',
      )
    })
  })

  test('completes and checks references in the saved model format', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('widgets/prompt_composition', {
      nodes: {
        1: {
          widgets_values: [
            JSON.stringify({
              text: 'Restyle ',
              referenceFormat: 'minimax-h3',
              variables: [],
            }),
          ],
        },
      },
    })
    const node = comfyPage.vueNodes.getNodeLocator('1')
    const prompt = node.getByRole('textbox', { name: 'Prompt', exact: true })

    await test.step('Complete a MiniMax picture reference on the node', async () => {
      await prompt.press('End')
      await prompt.pressSequentially('<pic2')
      await expect(
        comfyPage.page.getByRole('option', {
          name: '<Picture 2> Image reference',
          exact: true,
        }),
      ).toBeVisible()
      await prompt.press('Enter')
      await expect(prompt).toHaveValue('Restyle <Picture 2>')
      await expect(
        node
          .getByLabel('References in this prompt')
          .getByText('<Picture 2>', { exact: true }),
      ).toBeVisible()
    })

    await test.step('Hover a video beyond the model range to see why', async () => {
      await prompt.pressSequentially(' like <Video 4>')
      const outOfRange = node.locator('[data-token-issue="outOfRange"]')
      await expect(outOfRange).toHaveText('<Video 4>')
      const box = await outOfRange.boundingBox()
      await comfyPage.page.mouse.move(
        box!.x + box!.width / 2,
        box!.y + box!.height / 2,
      )
      await expect(
        comfyPage.page.getByRole('tooltip', {
          name: 'MiniMax H3 takes up to 3 videos',
        }),
      ).toBeVisible()
    })

    await test.step('Reload the workflow with its format intact', async () => {
      const workflow = await comfyPage.page.evaluate(() =>
        window.app!.graph.serialize(),
      )
      await comfyPage.workflow.loadGraphData(zComfyWorkflow.parse(workflow))
      await expect(prompt).toHaveValue('Restyle <Picture 2> like <Video 4>')
      await expect(
        node.getByRole('combobox', { name: 'Model reference format' }),
      ).toHaveText('MiniMax H3')
    })

    await test.step('Complete a paired dialogue tag inside a dialogue', async () => {
      await prompt.press('End')
      await prompt.pressSequentially(' <d>[English] <wh')
      await expect(
        comfyPage.page.getByRole('option', {
          name: '<whisper>…</whisper> Dialogue tag',
          exact: true,
        }),
      ).toBeVisible()
      await prompt.press('Enter')
      await prompt.pressSequentially('hi')
      await expect(prompt).toHaveValue(
        'Restyle <Picture 2> like <Video 4> <d>[English] <whisper>hi</whisper>',
      )
    })

    await test.step('Close the dialogue with the tag allowed at the caret', async () => {
      await prompt.press('End')
      await prompt.pressSequentially(' <')
      await expect(
        comfyPage.page.getByRole('option').first(),
      ).toHaveAccessibleName('</d> Dialogue tag')
      await prompt.press('Enter')
      await expect(prompt).toHaveValue(
        'Restyle <Picture 2> like <Video 4> <d>[English] <whisper>hi</whisper> </d>',
      )
    })

    await test.step('Complete a section heading at the start of a line', async () => {
      await prompt.press('Enter')
      await prompt.pressSequentially('sum')
      await expect(
        comfyPage.page.getByRole('option', {
          name: 'summary: Prompt section',
          exact: true,
        }),
      ).toBeVisible()
      await prompt.press('Enter')
      await prompt.pressSequentially('A vase')
      await expect(prompt).toHaveValue(
        'Restyle <Picture 2> like <Video 4> <d>[English] <whisper>hi</whisper> </d>\nsummary: A vase',
      )
    })

    await test.step('Insert a dialogue with its language selected', async () => {
      await prompt.press('Enter')
      await prompt.pressSequentially('<d')
      await expect(
        comfyPage.page.getByRole('option', {
          name: '<d>[English] </d> Dialogue tag',
          exact: true,
        }),
      ).toBeVisible()
      await prompt.press('Enter')
      await expect(prompt).toHaveValue(
        /\nsummary: A vase\n<d>\[English\] <\/d>$/,
      )
    })

    await test.step('Pick the dialogue language and speak the line', async () => {
      await prompt.pressSequentially('fr')
      await expect(
        comfyPage.page.getByRole('option', {
          name: '[French] Dialogue tag',
          exact: true,
        }),
      ).toBeVisible()
      await prompt.press('Enter')
      await prompt.pressSequentially('Bonjour')
      await expect(prompt).toHaveValue(
        /\nsummary: A vase\n<d>\[French\] Bonjour<\/d>$/,
      )
    })
  })
})
