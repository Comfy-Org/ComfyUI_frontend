import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { UserDataHelper } from '@e2e/fixtures/helpers/UserDataHelper'
import { collectConsoleErrors } from '@e2e/fixtures/utils/consoleErrorCollector'
import {
  expectNoVisibleErrors,
  trackVisibleErrors
} from '@e2e/fixtures/utils/errorSurfaces'
import { getGroupTitlePosition } from '@e2e/fixtures/utils/groupHelpers'
import {
  expectEndpoint,
  expectRenderedEndpoint,
  getSanitySnapshot,
  isPromptPostResponse,
  queueAndReadPng,
  setMiddleNodeMode
} from '@e2e/fixtures/utils/realExecution'
import { openMoreOptions } from '@e2e/fixtures/utils/selectionToolbox'
import { loadUserStylesheetsAsUser } from '@e2e/fixtures/utils/userStylesheet'

test.describe(
  'ECS migration: real model-free execution gaps',
  { tag: ['@canvas', '@workflow'] },
  () => {
    test.describe.configure({ timeout: 90_000 })
    test.use({
      initialSettings: {
        'Comfy.Workflow.Persist': true
      }
    })
    for (const renderer of [
      { name: 'LiteGraph', tag: [] },
      { name: 'Vue', tag: ['@vue-nodes'] }
    ]) {
      test.describe(renderer.name, { tag: renderer.tag }, () => {
        test('normal, mute, bypass and restore use backend semantics', async ({
          comfyPage
        }) => {
          await test.step('execute the normal scaled workflow', async () => {
            await comfyPage.workflow.loadWorkflow(
              'ecsMigration/model_free_execution'
            )
            expect(await queueAndReadPng(comfyPage)).toMatchObject({
              width: 128,
              height: 96
            })
          })

          await test.step('reject the muted workflow and restore its mode', async () => {
            await setMiddleNodeMode(comfyPage, 2)
            const mutedResponse =
              comfyPage.page.waitForResponse(isPromptPostResponse)
            await comfyPage.command.executeCommand('Comfy.QueuePrompt')
            const rejected = await mutedResponse
            expect(rejected.status()).toBe(400)
            expect(await rejected.text()).toContain(
              'Required input is missing: images'
            )
            await comfyPage.keyboard.press('Escape')
            await setMiddleNodeMode(comfyPage, 0)
          })

          const middle = await comfyPage.nodeOps.getNodeRefById('2')

          const bypassed =
            await test.step('bypass the middle node and execute the unscaled workflow', async () => {
              await middle.click('title')
              await comfyPage.keyboard.bypass()
              await expect(middle).toBeBypassed()
              const output = await queueAndReadPng(comfyPage)
              expect(output).toMatchObject({ width: 64, height: 48 })
              return output
            })

          await test.step('restore the middle node and execute the scaled workflow', async () => {
            await comfyPage.keyboard.bypass()
            await expect(middle).not.toBeBypassed()
            const restored = await queueAndReadPng(comfyPage)
            expect(restored).toMatchObject({ width: 128, height: 96 })
            expect(restored.filename).not.toBe(bypassed.filename)
          })
        })

        test('five UI disconnect/reconnect cycles survive saved-workflow reload', async ({
          comfyPage
        }) => {
          test.slow()
          test.setTimeout(180_000)
          await comfyPage.workflow.loadWorkflow(
            'ecsMigration/model_free_execution'
          )
          const sources = [
            await comfyPage.nodeOps.getNodeRefById('1'),
            await comfyPage.nodeOps.getNodeRefById('2')
          ]
          const target = await comfyPage.nodeOps.getNodeRefById('3')
          const input = await target.getInput(0)

          await test.step('alternate origins through five disconnect/reconnect cycles', async () => {
            for (let cycle = 0; cycle < 5; cycle++) {
              const position = await input.getPosition()
              {
                await using _control = await comfyPage.keyboard.hold('Control')
                await using _alt = await comfyPage.keyboard.hold('Alt')
                await comfyPage.page.mouse.click(position.x, position.y)
              }
              await comfyPage.nextFrame()
              await input.expectLinkCount(0)
              await sources[cycle % sources.length].connectOutput(0, target, 0)
              await input.expectLinkCount(1)
            }
            await sources[1].connectOutput(0, target, 0)
            await input.expectLinkCount(1)
          })

          const workflowName = `ecs-qa-032-${renderer.name}-${Date.now()}`
          await using _savedWorkflow =
            comfyPage.workflow.cleanupPersistedWorkflow(workflowName)

          await test.step('save and reload the final endpoint', async () => {
            await comfyPage.menu.topbar.saveWorkflowAs(workflowName)
            await comfyPage.workflow.reloadAndWaitForApp()
            await expectEndpoint({ comfyPage, targetId: '3', originId: '2' })
          })

          await test.step('execute the restored scaled workflow', async () => {
            expect(await queueAndReadPng(comfyPage)).toMatchObject({
              width: 128,
              height: 96
            })
          })
        })

        test('malformed conflicting origins retain the visibly chosen endpoint after save/reload', async ({
          comfyPage
        }) => {
          await test.step('load the conflicting origins and check the chosen endpoint', async () => {
            await comfyPage.workflow.loadWorkflow(
              'ecsMigration/conflicting_origins_execution'
            )
            await expectEndpoint({ comfyPage, targetId: '3', originId: '2' })
            await expectRenderedEndpoint({
              comfyPage,
              targetId: '3',
              originId: '2'
            })
          })

          const workflowName = `ecs-qa-040-${renderer.name}-${Date.now()}`
          await using _savedWorkflow =
            comfyPage.workflow.cleanupPersistedWorkflow(workflowName)

          await test.step('save and reload the chosen endpoint', async () => {
            await comfyPage.menu.topbar.saveWorkflowAs(workflowName)
            await comfyPage.workflow.reloadAndWaitForApp()
            await expectEndpoint({ comfyPage, targetId: '3', originId: '2' })
            await expectRenderedEndpoint({
              comfyPage,
              targetId: '3',
              originId: '2'
            })
          })

          await test.step('execute the workflow from the retained origin', async () => {
            expect(await queueAndReadPng(comfyPage)).toMatchObject({
              width: 128,
              height: 96
            })
          })
        })
      })
    }

    test.describe('editing sanity', () => {
      test.use({
        initialSettings: {
          'Comfy.Workflow.Persist': true,
          'Comfy.Canvas.LeftMouseClickBehavior': 'select',
          'Comfy.Canvas.SelectionToolbox': true
        }
      })

      test('sanity operations end with a real artifact and no console, page or toast errors', async ({
        comfyPage,
        comfyMouse
      }) => {
        const userData = new UserDataHelper(
          comfyPage.request,
          comfyPage.id,
          comfyPage.url
        )
        await userData.write('user.css', '')
        await loadUserStylesheetsAsUser(
          comfyPage.page,
          comfyPage.url,
          comfyPage.id
        )
        await userData.write('comfy.templates.json', '[]')
        await comfyPage.workflow.setupWorkflowsDirectory({})
        await userData.write('subgraphs/.keep', '')
        await userData.delete('subgraphs/.keep')
        const runtimeErrors = collectConsoleErrors(comfyPage.page)
        await trackVisibleErrors(comfyPage.page)

        const { source, target } =
          await test.step('create and connect an EmptyImage and a SaveImage', async () => {
            await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
            await comfyPage.searchBoxV2.addNode('Empty Im', {
              position: { x: 220, y: 220 }
            })
            await comfyPage.searchBoxV2.addNode('Save Image', {
              position: { x: 650, y: 220 }
            })
            await comfyPage.page.evaluate(() => {
              const graph = window.app!.graph
              const source = graph.nodes.find(
                (node) => node.type === 'EmptyImage'
              )!
              const target = graph.nodes.find(
                (node) => node.type === 'SaveImage'
              )!
              source.widgets![0].value = 64
              source.widgets![1].value = 48
              source.widgets![3].value = 0x336699
              target.widgets![0].value = 'ecs_qa_execution'
            })
            const source = (
              await comfyPage.nodeOps.getNodeRefsByType('EmptyImage')
            )[0]
            const target = (
              await comfyPage.nodeOps.getNodeRefsByType('SaveImage')
            )[0]
            await source.connectOutput(0, target, 0)
            return { source, target }
          })

        const sourceIds = [String(source.id), String(target.id)]

        await test.step('drag a node, then undo and redo the move', async () => {
          const originalPosition = await source.getPosition()
          await source.dragBy({ x: 80, y: 40 })
          const movedPosition = await source.getPosition()
          expect(movedPosition).not.toEqual(originalPosition)
          await comfyPage.keyboard.undo()
          await expect
            .poll(() => source.getPosition())
            .toEqual(originalPosition)
          await comfyPage.keyboard.press('Control+Shift+z')
          await expect.poll(() => source.getPosition()).toEqual(movedPosition)
        })

        await test.step('copy, paste and delete a single node', async () => {
          const originalNodeIds = new Set([source.id, target.id])
          await source.copy()
          await comfyPage.page.mouse.move(500, 500)
          await comfyPage.clipboard.paste()
          await comfyPage.expectNodeCount(3)
          const copiedSource = (
            await comfyPage.nodeOps.getNodeRefsByType('EmptyImage')
          ).find(({ id }) => !originalNodeIds.has(id))
          if (!copiedSource) throw new Error('Pasted EmptyImage node not found')
          await copiedSource.delete()
          await comfyPage.expectNodeCount(2)
          expect(
            new Set(
              (await comfyPage.nodeOps.getNodeRefsByType('EmptyImage')).map(
                ({ id }) => id
              )
            )
          ).toEqual(new Set([source.id]))
          await expect
            .poll(() =>
              comfyPage.page.evaluate(() => {
                const graph = window.app!.graph
                const target = graph.nodes.find(
                  (node) => node.type === 'SaveImage'
                )!
                const link = graph.links.get(target.inputs[0].link!)
                return {
                  linkCount: graph.links.size,
                  originId: String(link?.origin_id),
                  targetId: String(link?.target_id)
                }
              })
            )
            .toEqual({
              linkCount: 1,
              originId: String(source.id),
              targetId: String(target.id)
            })
        })

        await test.step('copy and paste the connected pair', async () => {
          const beforeCopy = await getSanitySnapshot(comfyPage)
          await comfyPage.nodeOps.boxSelectNodes(sourceIds)
          await expect
            .poll(async () =>
              (await comfyPage.nodeOps.getSelectedNodeIds()).map(String).sort()
            )
            .toEqual([...sourceIds].sort())
          await comfyPage.clipboard.copy()
          await comfyPage.page.mouse.move(700, 600)
          await comfyPage.clipboard.paste()
          const pastedIds = (await comfyPage.nodeOps.getSelectedNodeIds())
            .map(String)
            .sort()
          expect(pastedIds).toHaveLength(2)
          expect(pastedIds.every((id) => !sourceIds.includes(id))).toBe(true)
          const afterCopy = await getSanitySnapshot(comfyPage)
          const pastedByType = new Map(
            afterCopy.nodes
              .filter(({ id }) => pastedIds.includes(id))
              .map((node) => [node.type, node])
          )
          expect(
            beforeCopy.nodes.map(({ type }) => pastedByType.get(type)?.widgets)
          ).toEqual(beforeCopy.nodes.map(({ widgets }) => widgets))
          const pastedSource = pastedByType.get('EmptyImage')!
          const pastedTarget = pastedByType.get('SaveImage')!
          expect(
            afterCopy.links.filter(
              ({ originId, targetId }) =>
                pastedIds.includes(originId) || pastedIds.includes(targetId)
            )
          ).toEqual([
            {
              originId: pastedSource.id,
              originSlot: 0,
              targetId: pastedTarget.id,
              targetSlot: 0
            }
          ])
          await comfyPage.keyboard.delete()
          await comfyPage.expectNodeCount(2)
        })

        await test.step('pan, zoom and drag the selected pair', async () => {
          const beforeOffset = await comfyPage.canvasOps.getOffset()
          await comfyMouse.middleDrag({ x: 900, y: 650 }, { x: 973, y: 691 })
          expect(await comfyPage.canvasOps.getOffset()).not.toEqual(
            beforeOffset
          )
          const pannedScale = await comfyPage.canvasOps.getScale()
          await comfyPage.page.mouse.move(900, 650)
          await comfyPage.page.mouse.wheel(0, 200)
          await comfyPage.nextFrame()
          expect(await comfyPage.canvasOps.getScale()).not.toBe(pannedScale)
          await comfyPage.nodeOps.boxSelectNodes(sourceIds)
          const beforeDrag = await getSanitySnapshot(comfyPage)
          await source.dragBy({ x: 111, y: 69 })
          const afterDrag = await getSanitySnapshot(comfyPage)
          const sourceBefore = beforeDrag.nodes.find(
            ({ id }) => id === sourceIds[0]
          )!
          const sourceAfter = afterDrag.nodes.find(
            ({ id }) => id === sourceIds[0]
          )!
          const dragDelta = [
            sourceAfter.position[0] - sourceBefore.position[0],
            sourceAfter.position[1] - sourceBefore.position[1]
          ]
          expect(dragDelta[0]).not.toBe(0)
          expect(dragDelta[1]).not.toBe(0)
          const targetBefore = beforeDrag.nodes.find(
            (node) => node.id === sourceIds[1]
          )!
          const targetAfter = afterDrag.nodes.find(
            (node) => node.id === sourceIds[1]
          )!
          expect(
            targetAfter.position[0] - targetBefore.position[0]
          ).toBeCloseTo(dragDelta[0], 8)
          expect(
            targetAfter.position[1] - targetBefore.position[1]
          ).toBeCloseTo(dragDelta[1], 8)
          expect(afterDrag.links).toEqual(beforeDrag.links)
          await expectRenderedEndpoint({
            comfyPage,
            targetId: String(target.id),
            originId: String(source.id)
          })
        })

        await test.step('group, rename, recolor and drag the group', async () => {
          await comfyPage.keyboard.press('Control+g')
          await comfyPage.keyboard.press('Enter')
          const groupTitle = await getGroupTitlePosition(comfyPage, 'Group')
          await comfyPage.page.mouse.click(groupTitle.x, groupTitle.y)
          const menu = await openMoreOptions(comfyPage)
          await menu.getByText('Rename', { exact: true }).click()
          await comfyPage.nodeOps.promptDialogInput.fill('Sanity Pair')
          await comfyPage.nodeOps.promptDialogInput.press('Enter')
          const renamedTitle = await getGroupTitlePosition(
            comfyPage,
            'Sanity Pair'
          )
          await comfyPage.page.mouse.click(renamedTitle.x, renamedTitle.y)
          const renamedMenu = await openMoreOptions(comfyPage)
          await renamedMenu.getByText('Color', { exact: true }).click()
          await comfyPage.page
            .getByRole('menuitem', { name: 'Red', exact: true })
            .click()
          const groupBefore = await comfyPage.page.evaluate(() => {
            const group = window.app!.graph.groups.find(
              ({ title }) => title === 'Sanity Pair'
            )!
            return { color: group.color, position: [...group.pos] }
          })
          const expectedColor = await comfyPage.page.evaluate(
            () => window.LGraphCanvas!.node_colors.red.groupcolor
          )
          expect(groupBefore.color).toBe(expectedColor)
          const membersBefore = await getSanitySnapshot(comfyPage)
          await comfyPage.canvasOps.dragGroup({
            name: 'Sanity Pair',
            deltaX: 110,
            deltaY: 70
          })
          const membersAfter = await getSanitySnapshot(comfyPage)
          const groupAfter = await comfyPage.page.evaluate(() => {
            const group = window.app!.graph.groups.find(
              ({ title }) => title === 'Sanity Pair'
            )!
            return [...group.pos]
          })
          const groupDelta = [
            groupAfter[0] - groupBefore.position[0],
            groupAfter[1] - groupBefore.position[1]
          ]
          expect(groupDelta[0]).not.toBe(0)
          expect(groupDelta[1]).not.toBe(0)
          expect(
            sourceIds.map(
              (id) =>
                membersAfter.nodes.find((node) => node.id === id)!.position
            )
          ).toEqual(
            sourceIds.map((id) => {
              const { position } = membersBefore.nodes.find(
                (node) => node.id === id
              )!
              return [
                expect.closeTo(position[0] + groupDelta[0], 8),
                expect.closeTo(position[1] + groupDelta[1], 8)
              ]
            })
          )
        })

        await test.step('collapse a node and restore it from the draft after reload', async () => {
          const draftSaveStartedAt = Date.now()
          await source.toggleCollapse()
          await expect(source).toBeCollapsed()
          await comfyPage.workflow.waitForDraftIndexUpdatedSince(
            draftSaveStartedAt
          )
          const beforeReload = await getSanitySnapshot(comfyPage)
          await expectNoVisibleErrors(
            comfyPage.page,
            'before sanity draft reload'
          )
          await comfyPage.workflow.reloadAndWaitForApp()
          expect(await getSanitySnapshot(comfyPage)).toEqual(beforeReload)
          await expectRenderedEndpoint({
            comfyPage,
            targetId: String(target.id),
            originId: String(source.id)
          })
        })

        await test.step('queue the workflow and read the real artifact', async () => {
          const output = await queueAndReadPng(comfyPage)
          expect(output).toMatchObject({ width: 64, height: 48 })
        })

        await test.step('assert no console, page or toast errors', async () => {
          runtimeErrors.stop()
          expect(runtimeErrors.errors).toEqual([])
          await expectNoVisibleErrors(
            comfyPage.page,
            'after sanity operations and real Queue'
          )
        })
      })
    })
  }
)
