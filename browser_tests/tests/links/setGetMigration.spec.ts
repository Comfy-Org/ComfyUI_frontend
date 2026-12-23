import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { test as linkVisibilityTest } from '@e2e/fixtures/linkVisibilityFixture'
import { test as migrationTest } from '@e2e/fixtures/setGetMigrationFixture'
import { mergeTests } from '@playwright/test'
import { mapKeys } from 'es-toolkit'

const test = mergeTests(migrationTest, linkVisibilityTest)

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
  { renderer: 'Nodes 2.0', tag: ['@canvas', '@vue-nodes'] },
]) {
  test(
    `converts KJNodes and Easy-Use Set/Get nodes to named links and back with one undo in ${renderer}`,
    { tag },
    async ({ comfyPage, namedOutputs }) => {
      await comfyPage.workflow.loadWorkflow('links/kjnodes_set_get')
      await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

      const softExpect = expect.configure({ soft: true })
      const exportedClipFeed = () =>
        comfyPage.page.evaluate(async () => {
          const { output } = await window.app!.graphToPrompt()
          return output['16']?.inputs.clip
        })
      const setGetNodes = () =>
        comfyPage.page.evaluate((types) => {
          const rootGraph = window.app!.rootGraph
          const [subgraph] = rootGraph.subgraphs.values()
          const titles = (graph: typeof rootGraph) =>
            graph.nodes
              .filter(
                ({ type, title }) =>
                  types.includes(type) && !title.endsWith('_exportedClip'),
              )
              .map(({ title }) => title)
              .sort((a, b) => a.localeCompare(b))
          return { root: titles(rootGraph), subgraph: titles(subgraph) }
        }, setGetTypes)
      const innerClipLink = async () => {
        const link = await comfyPage.page.evaluate(() => {
          const [subgraph] = window.app!.rootGraph.subgraphs.values()
          const linkId = subgraph.nodes
            .find(({ type }) => type === 'CLIPTextEncode')
            ?.inputs.find(({ name }) => name === 'clip')?.link
          const saved = subgraph.asSerialisable()
          const link = saved.links?.find(({ id }) => id === linkId)
          if (!link) return

          const originInput = saved.inputs?.[link.origin_slot]
          return {
            originId: String(link.origin_id),
            originInput: originInput?.name,
            originInputId: originInput?.id,
            hidden: link.hidden,
            label: link.label,
            savedNames: Object.entries(saved.extra.outputNames ?? {}),
          }
        })
        if (!link) return

        const { originInputId, savedNames, ...rest } = link
        return {
          ...rest,
          savedNames: mapKeys(Object.fromEntries(savedNames), (_, key) =>
            key === originInputId ? 'origin input ID' : key,
          ),
        }
      }
      const named = { hidden: true, label: 'CLIP' }
      const convertEntry = comfyPage.contextMenu.menuItem(
        'Convert Set/Get Nodes to Named Links',
      )
      const clickEmptyCanvas = async (
        pos: [number, number],
        button: 'left' | 'right',
      ) => {
        const { x, y } = await comfyPage.canvasOps.canvasPosToClientPos(pos)
        await comfyPage.page.mouse.click(x, y, { button })
      }
      const openCanvasMenu = async () => {
        await clickEmptyCanvas([600, 600], 'right')
        await comfyPage.contextMenu.waitForOpen()
      }

      await test.step('The workflow loads with its Set/Get nodes', async () => {
        await softExpect.poll(setGetNodes).toEqual({
          root: ['Get_CLIP', 'Get_missing', 'Get_VAE', 'Set_CLIP', 'Set_VAE'],
          subgraph: ['Get_CLIP'],
        })
        expect(await exportedClipFeed(), 'original exported CLIP feed').toEqual(
          ['13', 1],
        )
      })

      await test.step('Converting replaces each pair with named links from the source output', async () => {
        await openCanvasMenu()
        await softExpect(
          comfyPage.contextMenu.menuItem('Repair'),
          'the entry sits in the Repair section',
        ).toBeVisible()
        await convertEntry.click()
        await expect
          .poll(setGetNodes, {
            message: 'only the Get with no Set node stays',
          })
          .toEqual({ root: ['Get_missing'], subgraph: [] })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(positive, 'clip'))
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: named,
          })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(passthrough, 'clip'), {
            message: 'a link from the Set node output stays visible',
          })
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: undefined,
          })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(subgraphNode, 'CLIP'), {
            message: 'the subgraph reads the name through a promoted input',
          })
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: named,
          })
        await softExpect
          .poll(innerClipLink, {
            message:
              'inside the subgraph, the encoder is a getter of the CLIP input, which holds and saves the name',
          })
          .toEqual({
            originId: '-10',
            originInput: 'CLIP',
            ...named,
            savedNames: {
              'origin input ID': [{ name: 'CLIP', label: 'CLIP' }],
            },
          })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(vaeDecode, 'vae'), {
            message: 'an Easy-Use pair converts the same way',
          })
          .toEqual({
            originId: String(loader),
            originSlot: vaeSlot,
            presentation: { hidden: true, label: 'VAE' },
          })
        await softExpect
          .poll(() => comfyPage.workflow.getUndoQueueSize())
          .toBe(1)
        softExpect(
          await exportedClipFeed(),
          'exported CLIP after Repair',
        ).toEqual(['13', 1])
        await softExpect(
          comfyPage.toast.withText('Converted 5 Set/Get nodes to named links'),
          'a toast reports the conversion and why Get_missing stayed',
        ).toContainText(
          'no Set node in its graph or in every graph that uses its subgraph (1)',
        )
      })

      await test.step('The canvas menu drops the entry once nothing is left to convert', async () => {
        await openCanvasMenu()
        await softExpect(convertEntry).toBeHidden()
        await clickEmptyCanvas([100, 600], 'left')
        await comfyPage.contextMenu.waitForHidden()
      })

      await test.step('One undo restores every Set/Get node and its links', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(setGetNodes).toEqual({
          root: ['Get_CLIP', 'Get_missing', 'Get_VAE', 'Set_CLIP', 'Set_VAE'],
          subgraph: ['Get_CLIP'],
        })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(positive, 'clip'))
          .toEqual({
            originId: String(getter),
            originSlot: 0,
            presentation: undefined,
          })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(passthrough, 'clip'))
          .toEqual({
            originId: String(setter),
            originSlot: 0,
            presentation: undefined,
          })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(subgraphNode, 'CLIP'))
          .toBeUndefined()
        await softExpect
          .poll(() => namedOutputs.getLinkInto(vaeDecode, 'vae'))
          .toEqual({
            originId: String(easyGetter),
            originSlot: 0,
            presentation: undefined,
          })
        softExpect(
          await exportedClipFeed(),
          'exported CLIP after Undo',
        ).toEqual(['13', 1])
      })

      await test.step('Redo converts them again', async () => {
        await comfyPage.keyboard.redo()
        await expect
          .poll(setGetNodes)
          .toEqual({ root: ['Get_missing'], subgraph: [] })
        await softExpect
          .poll(() => namedOutputs.getLinkInto(positive, 'clip'))
          .toEqual({
            originId: String(loader),
            originSlot: clipSlot,
            presentation: named,
          })
        softExpect(
          await exportedClipFeed(),
          'exported CLIP after Redo',
        ).toEqual(['13', 1])
      })
    },
  )
}

for (const {
  scenario,
  workflow,
  inputs,
  unconnected,
  checkIndependentLink,
  retainedSetter,
} of [
  {
    scenario: 'a muted Get in a Set/Get chain',
    workflow: 'set_get_muted_chain',
    inputs: { '9': { inputs: { clip: ['1', 1] } } },
    unconnected: '6',
    checkIndependentLink: true,
  },
  {
    scenario: 'duplicate ancestor setters',
    workflow: 'set_get_ambiguous_ancestor',
    inputs: { '10:24:32': { inputs: { text: ['1', 0] } } },
    unconnected: '10:24:32',
    retainedSetter: 'Root CLIP setter',
  },
  {
    scenario: 'nested input slot shift',
    workflow: 'set_get_nested_shift',
    inputs: {
      '10:24:32': { inputs: { text: ['1', 0], clip: ['10:21', 1] } },
    },
  },
  {
    scenario: 'shared subgraph identity',
    workflow: 'set_get_nested_shared',
    inputs: {
      '10:24:32': { inputs: { clip: ['10:21', 1] } },
      '11:44:32': { inputs: { clip: ['10:21', 1] } },
    },
  },
]) {
  test(
    `preserves prompt sources through Repair with ${scenario}`,
    {
      tag:
        workflow === 'set_get_muted_chain'
          ? ['@canvas', '@vue-nodes']
          : ['@canvas', '@subgraph', '@vue-nodes'],
    },
    async ({ comfyPage, runAndCapturePrompt, namedOutputs }) => {
      const { canvasOps, contextMenu } = comfyPage
      await comfyPage.workflow.loadWorkflow(`links/${workflow}`)

      await test.step('Run and check the original prompt sources', async () => {
        const prompt = await runAndCapturePrompt()
        expect(prompt).toMatchObject(inputs)
        if (unconnected)
          expect(prompt[unconnected].inputs).not.toHaveProperty('clip')
      })

      await test.step('Choose Convert Set/Get Nodes to Named Links in canvas Repair', async () => {
        const { x, y } = await canvasOps.canvasPosToClientPos([550, 420])
        await canvasOps.rightClick(x, y)
        await contextMenu.waitForOpen()
        await expect(contextMenu.menuItem('Repair')).toBeVisible()
        await contextMenu
          .menuItem('Convert Set/Get Nodes to Named Links')
          .click()
        await contextMenu.waitForHidden()
        await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
      })

      await test.step('Run again with the same prompt sources', async () => {
        const prompt = await runAndCapturePrompt()
        expect(prompt).toMatchObject(inputs)
        if (unconnected)
          expect(prompt[unconnected].inputs).not.toHaveProperty('clip')
        if (retainedSetter)
          await expect(
            comfyPage.vueNodes.getNodeByTitle(retainedSetter),
          ).toBeVisible()
        if (checkIndependentLink) {
          await expect
            .poll(() => namedOutputs.getLinkInto(toNodeId(9), 'clip'))
            .toEqual({
              originId: String(loader),
              originSlot: clipSlot,
              presentation: { hidden: true, label: 'independent' },
            })
        }
      })
    },
  )
}

test(
  'converts only the selected Set/Get node names from the node Repair menu',
  { tag: ['@canvas', '@vue-nodes'] },
  async ({ comfyPage, namedOutputs }) => {
    await comfyPage.workflow.loadWorkflow('links/kjnodes_set_get')
    await comfyPage.canvasOps.setOffset([0, -500])
    const getVae = comfyPage.vueNodes.getNodeLocator(String(easyGetter))
    await getVae.click()
    await comfyPage.contextMenu.openFor(getVae)
    await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
    await comfyPage.contextMenu.clickMenuItemExact(
      'Convert 2 Set/Get Nodes to Named Links',
    )

    await expect(getVae).toHaveCount(0)
    await expect(
      comfyPage.toast.withText('Converted 2 Set/Get nodes to named links'),
    ).toBeVisible()
    await expect
      .poll(() => namedOutputs.getLinkInto(vaeDecode, 'vae'))
      .toEqual({
        originId: String(loader),
        originSlot: vaeSlot,
        presentation: { hidden: true, label: 'VAE' },
      })
    await expect
      .poll(() => namedOutputs.getLinkInto(positive, 'clip'), {
        message: 'the unselected CLIP pair stays',
      })
      .toMatchObject({ originId: String(getter) })
  },
)

test(
  'reports duplicate ancestor setters as the reason Repair left their names unchanged',
  { tag: ['@canvas', '@subgraph', '@vue-nodes'] },
  async ({ comfyPage }) => {
    const { canvasOps, contextMenu } = comfyPage
    await comfyPage.workflow.loadWorkflow('links/set_get_ambiguous_ancestor')
    const { x, y } = await canvasOps.canvasPosToClientPos([550, 420])
    await canvasOps.rightClick(x, y)
    await contextMenu.waitForOpen()
    await contextMenu.menuItem('Convert Set/Get Nodes to Named Links').click()

    await expect(
      comfyPage.toast.withText('Converted 2 Set/Get nodes to named links'),
    ).toContainText('name set more than once (3)')
  },
)
