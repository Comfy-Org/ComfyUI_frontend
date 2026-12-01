import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'

const MARKER = '255,0,0,255'
const CLEAR = '0,0,0,0'

async function nodeIdOfType(comfyPage: ComfyPage, type: string) {
  const [ref] = await comfyPage.nodeOps.getNodeRefsByType(type)
  return ref.id
}

function paintMarkers(comfyPage: ComfyPage, painter: NodeId, target: NodeId) {
  return comfyPage.page.evaluate(
    ({ painter, target }) => {
      const graph = window.app!.graph
      const node = graph.getNodeById(painter)!
      const other = graph.getNodeById(target)!
      node.onDrawForeground = (ctx) => {
        ctx.fillStyle = '#f00'
        ctx.fillRect(0, 0, 20, 20)
        ctx.fillRect(
          other.pos[0] - node.pos[0] + other.size[0] / 2 - 10,
          other.pos[1] - node.pos[1] + other.size[1] / 2 - 10,
          20,
          20
        )
      }
      window.app!.canvas.setDirty(true, true)
    },
    { painter, target }
  )
}

function overlayPixelAt(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  where: 'corner' | 'center'
) {
  return comfyPage.page.evaluate(
    ({ nodeId, where }) => {
      const canvas = window.app!.canvas
      const overlay = canvas.overlayCanvas!
      const node = canvas.graph!.getNodeById(nodeId)!
      const graphPoint: [number, number] =
        where === 'corner'
          ? [node.pos[0] + 10, node.pos[1] + 10]
          : [node.pos[0] + node.size[0] / 2, node.pos[1] + node.size[1] / 2]
      const [x, y] = canvas.ds.convertOffsetToCanvas(graphPoint)
      const scale = overlay.width / overlay.clientWidth
      const { data } = overlay
        .getContext('2d')!
        .getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1)
      return Array.from(data).join(',')
    },
    { nodeId, where }
  )
}

test.describe(
  'Vue node foreground hooks',
  { tag: ['@vue-nodes', '@canvas'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('default')
      await fitToViewInstant(comfyPage)
    })

    test('draws above its node and hides under nodes stacked above', async ({
      comfyPage
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const target = await nodeIdOfType(comfyPage, 'KSampler')
      await paintMarkers(comfyPage, painter, target)

      await test.step('the marker over the painting node is visible', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(MARKER)
      })

      await test.step('a node stacked above hides the marker', async () => {
        await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'center'))
          .toBe(CLEAR)
      })

      await test.step('raising the painting node shows the marker again', async () => {
        await (
          await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')
        ).select()
        await expect
          .poll(() => overlayPixelAt(comfyPage, target, 'center'))
          .toBe(MARKER)
      })
    })

    test('a hook that sets no fill draws in the node title color like the classic renderer', async ({
      comfyPage
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      await comfyPage.page.evaluate((painter) => {
        window.app!.graph.getNodeById(painter)!.onDrawForeground = (ctx) => {
          ctx.fillRect(0, 0, 20, 20)
        }
        window.app!.canvas.setDirty(true, true)
      }, painter)

      await test.step('unselected nodes use the title color', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe('153,153,153,255')
      })

      await test.step('selected nodes use the selected title color', async () => {
        await (
          await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')
        ).select()
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe('255,255,255,255')
      })
    })

    test('a throwing hook does not stop other nodes drawing', async ({
      comfyPage
    }) => {
      const painter = await nodeIdOfType(comfyPage, 'EmptyLatentImage')
      const broken = await nodeIdOfType(comfyPage, 'KSampler')
      await comfyPage.page.evaluate((broken) => {
        window.app!.graph.getNodeById(broken)!.onDrawForeground = (ctx) => {
          ctx.translate(10_000, 10_000)
          ctx.save()
          ctx.save()
          throw new Error('foreground hook failure')
        }
      }, broken)
      await (await comfyPage.vueNodes.getFixtureByTitle('KSampler')).select()
      await (
        await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')
      ).select()
      await paintMarkers(comfyPage, painter, broken)

      await test.step('the healthy node still draws', async () => {
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(MARKER)
      })

      await test.step('later frames still clear the whole overlay', async () => {
        await comfyPage.page.evaluate((painter) => {
          window.app!.graph.getNodeById(painter)!.onDrawForeground = undefined
          window.app!.canvas.setDirty(true, true)
        }, painter)
        await expect
          .poll(() => overlayPixelAt(comfyPage, painter, 'corner'))
          .toBe(CLEAR)
      })
    })
  }
)
