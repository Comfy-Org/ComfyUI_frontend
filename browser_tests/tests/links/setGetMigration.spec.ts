import { mergeTests } from '@playwright/test'

import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test as simulacraTest } from '@e2e/fixtures/ecosystemSimulacraFixture'
import { test as linkVisibilityTest } from '@e2e/fixtures/linkVisibilityFixture'

const test = mergeTests(simulacraTest, linkVisibilityTest)

const loader = toNodeId(1)
const setter = toNodeId(2)
const getter = toNodeId(3)
const positive = toNodeId(4)
const passthrough = toNodeId(5)
const subgraphNode = toNodeId(9)
const easyGetter = toNodeId(11)
const vaeDecode = toNodeId(12)
const clipSlot = 1
const vaeSlot = 2
const setGetTypes = ['SetNode', 'GetNode', 'easy setNode', 'easy getNode']

for (const { renderer, tag } of [
  { renderer: 'the classic canvas', tag: ['@canvas'] },
  { renderer: 'Nodes 2.0', tag: ['@canvas', '@vue-nodes'] }
]) {
  test(
    `converts KJNodes and Easy-Use Set/Get nodes to named links and back with one undo in ${renderer}`,
    { tag },
    async ({ comfyPage, linkVisibility }) => {
      await comfyPage.workflow.loadWorkflow('links/kjnodes_set_get')
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

      const softExpect = expect.configure({ soft: true })
      const setGetNodes = () =>
        comfyPage.page.evaluate((types) => {
          const rootGraph = window.app!.rootGraph
          const [subgraph] = rootGraph.subgraphs.values()
          const titles = (graph: typeof rootGraph) =>
            graph.nodes
              .filter(({ type }) => types.includes(type))
              .map(({ title }) => title)
              .sort((a, b) => a.localeCompare(b))
          return { root: titles(rootGraph), subgraph: titles(subgraph) }
        }, setGetTypes)
      const innerClipOrigin = () =>
        comfyPage.page.evaluate(() => {
          const [subgraph] = window.app!.rootGraph.subgraphs.values()
          const linkId = subgraph.nodes
            .find(({ type }) => type === 'CLIPTextEncode')
            ?.inputs.find(({ name }) => name === 'clip')?.link
          const link = linkId == null ? undefined : subgraph.getLink(linkId)
          return link && String(link.origin_id)
        })
      const named = { hidden: true, label: 'CLIP' }
      const convertEntry = comfyPage.contextMenu.menuItem(
        'Convert Set/Get Nodes to Named Links'
      )
      const clickEmptyCanvas = async (
        pos: [number, number],
        button: 'left' | 'right'
      ) => {
        const { x, y } = await comfyPage.canvasOps.canvasPosToClientPos(pos)
        await comfyPage.page.mouse.click(x, y, { button })
      }
      const openCanvasMenu = async () => {
        await clickEmptyCanvas([600, 600], 'right')
        await expect(comfyPage.contextMenu.litegraphContextMenu).toBeVisible()
      }

      await test.step('The workflow loads with its Set/Get nodes', async () => {
        await softExpect.poll(setGetNodes).toEqual({
          root: ['Get_CLIP', 'Get_missing', 'Get_VAE', 'Set_CLIP', 'Set_VAE'],
          subgraph: ['Get_CLIP']
        })
      })

      await test.step('Converting replaces each pair with named links from the source output', async () => {
        await openCanvasMenu()
        await softExpect(
          comfyPage.contextMenu.menuItem('Repair'),
          'the entry sits in the Repair section'
        ).toBeVisible()
        await convertEntry.click()
        await expect
          .poll(setGetNodes, {
            message: 'only the Get with no Set node stays'
          })
          .toEqual({ root: ['Get_missing'], subgraph: [] })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(positive, 'clip'))
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: named
          })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(passthrough, 'clip'), {
            message: 'a link from the Set node output stays visible'
          })
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: undefined
          })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(subgraphNode, 'CLIP'), {
            message: 'the subgraph reads the name through a promoted input'
          })
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: named
          })
        await softExpect.poll(innerClipOrigin).toBe('-10')
        await softExpect
          .poll(() => linkVisibility.getLinkInto(vaeDecode, 'vae'), {
            message: 'an Easy-Use pair converts the same way'
          })
          .toEqual({
            originId: String(loader),
            originSlot: vaeSlot,
            presentation: { hidden: true, label: 'VAE' }
          })
        await softExpect
          .poll(() => comfyPage.workflow.getUndoQueueSize())
          .toBe(1)
      })

      await test.step('The canvas menu drops the entry once nothing is left to convert', async () => {
        await openCanvasMenu()
        await softExpect(convertEntry).toBeHidden()
        await clickEmptyCanvas([100, 600], 'left')
        await expect(comfyPage.contextMenu.litegraphContextMenu).toHaveCount(0)
      })

      await test.step('One undo restores every Set/Get node and its links', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(setGetNodes).toEqual({
          root: ['Get_CLIP', 'Get_missing', 'Get_VAE', 'Set_CLIP', 'Set_VAE'],
          subgraph: ['Get_CLIP']
        })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(positive, 'clip'))
          .toEqual({
            originId: String(getter),
            originSlot: 0,
            presentation: undefined
          })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(passthrough, 'clip'))
          .toEqual({
            originId: String(setter),
            originSlot: 0,
            presentation: undefined
          })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(subgraphNode, 'CLIP'))
          .toBeUndefined()
        await softExpect
          .poll(() => linkVisibility.getLinkInto(vaeDecode, 'vae'))
          .toEqual({
            originId: String(easyGetter),
            originSlot: 0,
            presentation: undefined
          })
      })

      await test.step('Redo converts them again', async () => {
        await comfyPage.keyboard.redo()
        await expect
          .poll(setGetNodes)
          .toEqual({ root: ['Get_missing'], subgraph: [] })
        await softExpect
          .poll(() => linkVisibility.getLinkInto(positive, 'clip'))
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: named
          })
      })
    }
  )
}
