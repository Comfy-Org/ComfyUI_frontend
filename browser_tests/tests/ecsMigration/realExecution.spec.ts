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
  marqueeNodes,
  queueAndReadPng,
  setMode
} from '@e2e/fixtures/utils/realExecution'
import { openMoreOptions } from '@e2e/fixtures/utils/selectionToolbox'
import { loadUserStylesheetsAsUser } from '@e2e/fixtures/utils/userStylesheet'

test.describe(
  'ECS migration: real model-free execution gaps',
  { tag: ['@canvas', '@workflow'] },
  () => {
    // Every case boots the app through the comfyPage fixture and then runs a
    // real backend prompt. The fixture setup counts against the test timeout,
    // so the budget has to be set here: a test.setTimeout() in the body only
    // takes effect after setup has already spent the 15s project default.
    test.describe.configure({ timeout: 90_000 })
    test.use({
      initialSettings: {
        'Comfy.TutorialCompleted': true,
        'Comfy.Workflow.Persist': true,
        'Comfy.UseNewMenu': 'Top'
      }
    })
    for (const vueNodesEnabled of [false, true]) {
      test(`normal, mute, bypass and restore use backend semantics (VueNodes=${vueNodesEnabled})`, async ({
        comfyPage
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled
        )
        await comfyPage.workflow.loadWorkflow(
          'ecsMigration/model_free_execution'
        )
        const normal = await queueAndReadPng(comfyPage)
        expect(normal).toMatchObject({ width: 128, height: 96 })

        await setMode(comfyPage, 2)
        const mutedResponse = comfyPage.page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            new URL(response.url()).pathname.endsWith('/prompt')
        )
        await comfyPage.command.executeCommand('Comfy.QueuePrompt')
        const rejected = await mutedResponse
        expect(rejected.status()).toBe(400)
        expect(await rejected.text()).toContain(
          'Required input is missing: images'
        )

        await comfyPage.page.keyboard.press('Escape')
        await setMode(comfyPage, 0)
        const middle = (
          await comfyPage.nodeOps.getNodeRefsByType('ImageScale')
        )[0]
        await middle.click('title')
        await comfyPage.canvas.press('Control+b')
        await expect.poll(() => middle.isBypassed()).toBe(true)
        const bypassed = await queueAndReadPng(comfyPage)
        expect(bypassed).toMatchObject({ width: 64, height: 48 })

        await comfyPage.canvas.press('Control+b')
        await expect.poll(() => middle.isBypassed()).toBe(false)
        const restored = await queueAndReadPng(comfyPage)
        expect(restored).toMatchObject({ width: 128, height: 96 })
        expect(restored.filename).not.toBe(bypassed.filename)
      })

      test(`five UI disconnect/reconnect cycles survive saved-workflow reload (VueNodes=${vueNodesEnabled})`, async ({
        comfyPage
      }) => {
        test.slow()
        test.setTimeout(180_000)
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled
        )
        await comfyPage.workflow.loadWorkflow(
          'ecsMigration/model_free_execution'
        )
        const sources = [
          (await comfyPage.nodeOps.getNodeRefsByType('EmptyImage'))[0],
          (await comfyPage.nodeOps.getNodeRefsByType('ImageScale'))[0]
        ]
        const target = (
          await comfyPage.nodeOps.getNodeRefsByType('SaveImage')
        )[0]
        const input = await target.getInput(0)
        for (let cycle = 0; cycle < 5; cycle++) {
          const position = await input.getPosition()
          await comfyPage.page.keyboard.down('Control')
          await comfyPage.page.keyboard.down('Alt')
          await comfyPage.page.mouse.click(position.x, position.y)
          await comfyPage.page.keyboard.up('Alt')
          await comfyPage.page.keyboard.up('Control')
          await input.expectLinkCount(0)
          await sources[cycle % sources.length].connectOutput(0, target, 0)
          await input.expectLinkCount(1)
        }
        await sources[1].connectOutput(0, target, 0)
        await input.expectLinkCount(1)
        const workflowName = `ecs-qa-032-${vueNodesEnabled}-${Date.now()}`
        await comfyPage.menu.topbar.saveWorkflowAs(workflowName)
        await comfyPage.page.reload()
        await comfyPage.waitForAppReady()
        await expectEndpoint(comfyPage, '3', '2')
        expect(await queueAndReadPng(comfyPage)).toMatchObject({
          width: 128,
          height: 96
        })
      })

      test(`malformed conflicting origins retain the visibly chosen endpoint after save/reload (VueNodes=${vueNodesEnabled})`, async ({
        comfyPage
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled
        )
        await comfyPage.workflow.loadWorkflow(
          'ecsMigration/conflicting_origins_execution'
        )
        await expectEndpoint(comfyPage, '3', '2')
        await expectRenderedEndpoint(comfyPage, '3', '2')
        const workflowName = `ecs-qa-040-${vueNodesEnabled}-${Date.now()}`
        await comfyPage.menu.topbar.saveWorkflowAs(workflowName)
        await comfyPage.page.reload()
        await comfyPage.waitForAppReady()
        await expectEndpoint(comfyPage, '3', '2')
        await expectRenderedEndpoint(comfyPage, '3', '2')
        expect(await queueAndReadPng(comfyPage)).toMatchObject({
          width: 128,
          height: 96,
          rgb: [0x33, 0x66, 0x99]
        })
      })
    }

    test('sanity operations end with a real artifact and no console, page or toast errors', async ({
      comfyPage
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
      // A worker user that no earlier test saved a workflow for has no
      // workflows directory, and the reload's workflow listing then 404s.
      await comfyPage.workflow.setupWorkflowsDirectory({})
      await userData.write('subgraphs/.keep', '')
      await userData.delete('subgraphs/.keep')
      const runtimeErrors = collectConsoleErrors(comfyPage.page)
      await trackVisibleErrors(comfyPage.page)
      await comfyPage.settings.setSetting(
        'Comfy.Canvas.LeftMouseClickBehavior',
        'select'
      )
      await comfyPage.settings.setSetting('Comfy.Canvas.SelectionToolbox', true)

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
        const titlePosition = await source.getTitlePosition()
        await comfyPage.page.mouse.move(titlePosition.x, titlePosition.y)
        await comfyPage.page.mouse.down()
        await comfyPage.page.mouse.move(
          titlePosition.x + 80,
          titlePosition.y + 40
        )
        await comfyPage.page.mouse.up()
        const movedPosition = await source.getPosition()
        expect(movedPosition).not.toEqual(originalPosition)
        await comfyPage.page.keyboard.press('Control+z')
        await expect.poll(() => source.getPosition()).toEqual(originalPosition)
        await comfyPage.page.keyboard.press('Control+Shift+z')
        await expect.poll(() => source.getPosition()).toEqual(movedPosition)
      })

      await test.step('copy, paste and delete a single node', async () => {
        const originalNodeIds = new Set([source.id, target.id])
        await source.copy()
        await comfyPage.page.mouse.move(500, 500)
        await comfyPage.clipboard.paste()
        await expect.poll(() => comfyPage.nodeOps.getNodeCount()).toBe(3)
        const copiedSource = (
          await comfyPage.nodeOps.getNodeRefsByType('EmptyImage')
        ).find(({ id }) => !originalNodeIds.has(id))
        if (!copiedSource) throw new Error('Pasted EmptyImage node not found')
        await copiedSource.delete()
        await expect.poll(() => comfyPage.nodeOps.getNodeCount()).toBe(2)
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
        await marqueeNodes(comfyPage, sourceIds)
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
        for (const original of beforeCopy.nodes) {
          expect(pastedByType.get(original.type)?.widgets).toEqual(
            original.widgets
          )
        }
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
        await expect.poll(() => comfyPage.nodeOps.getNodeCount()).toBe(2)
      })

      await test.step('pan, zoom and drag the selected pair', async () => {
        const beforeView = await comfyPage.page.evaluate(() => ({
          scale: window.app!.canvas.ds.scale,
          offset: [...window.app!.canvas.ds.offset]
        }))
        await comfyPage.page.mouse.move(900, 650)
        await comfyPage.page.mouse.down({ button: 'middle' })
        await comfyPage.page.mouse.move(973, 691)
        await comfyPage.page.mouse.up({ button: 'middle' })
        await comfyPage.nextFrame()
        const pannedView = await comfyPage.page.evaluate(() => ({
          scale: window.app!.canvas.ds.scale,
          offset: [...window.app!.canvas.ds.offset]
        }))
        expect(pannedView.offset).not.toEqual(beforeView.offset)
        await comfyPage.page.mouse.move(900, 650)
        await comfyPage.page.mouse.wheel(0, 200)
        await comfyPage.nextFrame()
        const zoomedScale = await comfyPage.page.evaluate(
          () => window.app!.canvas.ds.scale
        )
        expect(zoomedScale).not.toBe(pannedView.scale)
        await marqueeNodes(comfyPage, sourceIds)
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
        for (const id of sourceIds) {
          const nodeBefore = beforeDrag.nodes.find((node) => node.id === id)!
          const nodeAfter = afterDrag.nodes.find((node) => node.id === id)!
          expect(nodeAfter.position[0] - nodeBefore.position[0]).toBeCloseTo(
            dragDelta[0],
            8
          )
          expect(nodeAfter.position[1] - nodeBefore.position[1]).toBeCloseTo(
            dragDelta[1],
            8
          )
        }
        expect(afterDrag.links).toEqual(beforeDrag.links)
        await expectRenderedEndpoint(
          comfyPage,
          String(target.id),
          String(source.id)
        )
      })

      await test.step('group, rename, recolor and drag the group', async () => {
        await comfyPage.page.keyboard.press('Control+g')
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
        expect(groupBefore.color).toBe('#A88')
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
        for (const id of sourceIds) {
          const nodeBefore = membersBefore.nodes.find((node) => node.id === id)!
          const nodeAfter = membersAfter.nodes.find((node) => node.id === id)!
          expect(nodeAfter.position[0] - nodeBefore.position[0]).toBeCloseTo(
            groupDelta[0],
            8
          )
          expect(nodeAfter.position[1] - nodeBefore.position[1]).toBeCloseTo(
            groupDelta[1],
            8
          )
        }
      })

      await test.step('collapse a node and restore it from the draft after reload', async () => {
        const draftSaveStartedAt = Date.now()
        await source.toggleCollapse()
        await comfyPage.workflow.waitForDraftIndexUpdatedSince(
          draftSaveStartedAt
        )
        const beforeReload = await getSanitySnapshot(comfyPage)
        await comfyPage.workflow.reloadAndWaitForApp()
        expect(await getSanitySnapshot(comfyPage)).toEqual(beforeReload)
        await expectRenderedEndpoint(
          comfyPage,
          String(target.id),
          String(source.id)
        )
        await expect
          .poll(() =>
            comfyPage.page.evaluate(() => {
              const group = window.app!.graph.groups.find(
                ({ title }) => title === 'Sanity Pair'
              )
              return group && { title: group.title, color: group.color }
            })
          )
          .toEqual({ title: 'Sanity Pair', color: '#A88' })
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
  }
)
