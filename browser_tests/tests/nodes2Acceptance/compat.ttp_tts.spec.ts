import type { Locator } from '@playwright/test'

import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  nodeScreenRect,
  showEmptyGraphAtZoomOne,
  widgetState
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'

const SUFFIX = process.env.NC14_ORIGINAL_TYPES === '1' ? '' : ' (Compat)'

interface PanelCase {
  type: string
  panel: string
  css: string
  control: (panel: Locator) => Locator
  widget: string
  after: unknown
}

const CASES: PanelCase[] = [
  {
    type: 'TTP_Smart_Tile_Interactive_Crop_Experimental',
    panel: 'smart_tile_editor',
    css: '.ttp-smart-tile-editor',
    control: (panel) =>
      panel.getByRole('button', { name: 'Add tile', exact: true }),
    widget: 'layout_json',
    after: 5
  },
  {
    type: 'OmniVoiceInstructionBuilderNode',
    panel: 'omnivoice_instruction_builder_panel',
    css: '.omnivoice-instruction-builder-panel',
    control: (panel) => panel.getByRole('button', { name: 'CN', exact: true }),
    widget: 'accent',
    after: 'chinese accent'
  },
  {
    type: 'SRTAdvancedOptionsNode',
    panel: 'srt_advanced_options_panel',
    css: '.srt-advanced-options-panel',
    control: (panel) =>
      panel
        .locator('.srt-input-row', { hasText: 'TTS-Ready Mode' })
        .locator('label.srt-switch'),
    widget: 'tts_ready_mode',
    after: true
  }
]

async function panelLayout(comfyPage: ComfyPage, id: NodeId, panel: string) {
  return comfyPage.page.evaluate(
    ({ nodeId, panel }) => {
      const node = window.app!.graph.getNodeById(nodeId)!
      const element = (
        node.widgets!.find((widget) => widget.name === panel) as {
          element?: HTMLElement
        }
      ).element!
      const nodeElement = document.querySelector(`[data-node-id="${nodeId}"]`)
      const widgetCentres = nodeElement
        ? [...nodeElement.querySelectorAll('[data-widget-name]')]
            .filter((row) => !row.contains(element) && !element.contains(row))
            .map((row) => {
              const r = row.getBoundingClientRect()
              return {
                name: row.getAttribute('data-widget-name'),
                x: r.x + r.width / 2,
                y: r.y + r.height / 2
              }
            })
        : node
            .widgets!.filter(
              (widget) =>
                !widget.hidden &&
                widget.name !== panel &&
                Number.isFinite(widget.y)
            )
            .map((widget) => {
              const height =
                widget.computedHeight ?? window.LiteGraph!.NODE_WIDGET_HEIGHT
              const [x, y] = window.app!.canvasPosToClientPos([
                node.pos[0] + node.size[0] / 2,
                node.pos[1] + widget.y + height / 2
              ])
              return { name: widget.name, x, y }
            })
      const covered = widgetCentres
        .filter(({ x, y }) => element.contains(document.elementFromPoint(x, y)))
        .map(({ name }) => name)
      const controls = [
        ...element.querySelectorAll<HTMLElement>(
          'button, select, textarea, label, input:not([type="checkbox"])'
        )
      ].filter((control) => {
        const r = control.getBoundingClientRect()
        return (
          control.offsetParent !== null &&
          r.width > 2 &&
          r.height > 2 &&
          r.bottom < window.innerHeight
        )
      })
      const unreachable = controls
        .filter((control) => {
          const r = control.getBoundingClientRect()
          const hit = document.elementFromPoint(
            r.x + r.width / 2,
            r.y + r.height / 2
          )
          return !hit || !control.contains(hit)
        })
        .map((control) => control.textContent.trim().slice(0, 30))
      const { x, y, width, height } = element.getBoundingClientRect()
      return {
        panel: { x, y, width, height },
        covered,
        controls: controls.length,
        unreachable
      }
    },
    { nodeId: id, panel }
  )
}

async function changedValue(
  comfyPage: ComfyPage,
  id: NodeId,
  { widget }: PanelCase
) {
  const value = await widgetState(comfyPage, id, widget, ['value'])
  return widget === 'layout_json'
    ? (JSON.parse(String(value)) as { tiles: unknown[] }).tiles.length
    : value
}

test.use({ viewport: { width: 1600, height: 1400 } })

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `Comfyui_TTP_Toolset and TTS-Audio-Suite NC-14 panels${SUFFIX} on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      for (const entry of CASES) {
        const type = `${entry.type}${SUFFIX}`

        test(`${type} keeps its panel in its own row and covers no widget`, async ({
          comfyPage
        }) => {
          const id = await addPackNode(comfyPage, type, [120, 80])
          await expect(comfyPage.page.locator(entry.css)).toBeVisible()
          const node = await nodeScreenRect(comfyPage, id)
          const layout = await panelLayout(comfyPage, id, entry.panel)

          expect(
            layout.panel.y,
            'panel starts below the title'
          ).toBeGreaterThan(node.y + 20)
          expect(
            layout.panel.y + layout.panel.height,
            'panel ends inside the node'
          ).toBeLessThanOrEqual(node.y + node.height + 2)
          expect(layout.covered, 'widgets under the panel').toEqual([])
          expect(layout.controls).toBeGreaterThan(0)
          expect(layout.unreachable, 'panel controls under something').toEqual(
            []
          )
        })

        test(`${type} reacts to a click on a panel control`, async ({
          comfyPage
        }) => {
          const id = await addPackNode(comfyPage, type, [120, 80])
          await entry.control(comfyPage.page.locator(entry.css)).click()

          await expect
            .poll(() => changedValue(comfyPage, id, entry))
            .toEqual(entry.after)
        })
      }

      test(`TTP_Smart_Tile_Interactive_Crop_Experimental${SUFFIX} resizes a tile dragged by its handle`, async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          `TTP_Smart_Tile_Interactive_Crop_Experimental${SUFFIX}`,
          [120, 80]
        )
        const firstTileRight = async () => {
          const value = await widgetState(comfyPage, id, 'layout_json', [
            'value'
          ])
          return (JSON.parse(String(value)) as { tiles: { x1: number }[] })
            .tiles[0].x1
        }
        const before = await firstTileRight()
        const handle = comfyPage.page
          .locator('.ttp-smart-tile-editor')
          .getByTitle('Resize tile 1', { exact: true })
        const box = (await handle.boundingBox())!
        const { mouse } = comfyPage.page

        await mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await mouse.down()
        await mouse.move(box.x - 40, box.y - 40, { steps: 5 })
        await mouse.up()

        await expect.poll(firstTileRight).toBeLessThan(before)
      })

      test(`TTP_Smart_Tile_Interactive_Crop_Experimental${SUFFIX} applies a server layout only to the editor it names`, async ({
        comfyPage
      }) => {
        const type = `TTP_Smart_Tile_Interactive_Crop_Experimental${SUFFIX}`
        const first = await addPackNode(comfyPage, type, [120, 80])
        const second = await addPackNode(comfyPage, type, [760, 80])
        const sendLayout = (nodeId: NodeId, message: string) =>
          comfyPage.page.evaluate(
            ({ nodeId, message }) =>
              EventTarget.prototype.dispatchEvent.call(
                window.app!.api,
                new CustomEvent('ttp-smart-tile-layout', {
                  detail: { node_id: String(nodeId), ok: true, message }
                })
              ),
            { nodeId, message }
          )
        const status = (nodeId: NodeId) =>
          comfyPage.page.evaluate(
            (nodeId) =>
              Reflect.get(
                window.app!.graph.getNodeById(nodeId)!,
                'ttpSmartTileStatus'
              ),
            nodeId
          )

        await sendLayout(first, 'Layout for the first editor')

        expect(await status(first)).toBe('Layout for the first editor')
        expect(await status(second)).not.toBe('Layout for the first editor')

        await comfyPage.page.evaluate((nodeId) => {
          const graph = window.app!.graph
          graph.remove(graph.getNodeById(nodeId)!)
        }, first)
        await sendLayout(second, 'Layout for the second editor')

        expect(await status(second)).toBe('Layout for the second editor')
      })

      test(`TTP_Smart_Tile_Interactive_Crop_Experimental${SUFFIX} listens for server layouts only while an editor is in the graph`, async ({
        comfyPage
      }) => {
        const counts = await comfyPage.page.evaluate((type) => {
          const api = window.app!.api
          const graph = window.app!.graph
          const live = new Set<unknown>()
          const layoutEvent: string = 'ttp-smart-tile-layout'
          const add = api.addEventListener
          const remove = api.removeEventListener
          const track =
            (method: typeof add, update: (listener: unknown) => void) =>
            (...args: Parameters<typeof add>) => {
              if (args[0] === layoutEvent) update(args[1])
              return Reflect.apply(method, api, args)
            }
          Reflect.set(
            api,
            'addEventListener',
            track(add, (listener) => live.add(listener))
          )
          Reflect.set(
            api,
            'removeEventListener',
            track(remove, (listener) => live.delete(listener))
          )
          try {
            window.LiteGraph!.createNode(type)
            const createdOnly = live.size
            const node = window.LiteGraph!.createNode(type)!
            graph.add(node)
            const added = live.size
            graph.remove(node)
            return { createdOnly, added, removed: live.size }
          } finally {
            Reflect.set(api, 'addEventListener', add)
            Reflect.set(api, 'removeEventListener', remove)
          }
        }, `TTP_Smart_Tile_Interactive_Crop_Experimental${SUFFIX}`)

        expect(counts).toEqual({ createdOnly: 0, added: 1, removed: 0 })
      })

      test(`OmniVoiceInstructionBuilderNode${SUFFIX} passes the wheel over its panel to the canvas`, async ({
        comfyPage
      }) => {
        await addPackNode(
          comfyPage,
          `OmniVoiceInstructionBuilderNode${SUFFIX}`,
          [120, 80]
        )
        const view = () =>
          comfyPage.page.evaluate(() => {
            const { scale, offset } = window.app!.canvas.ds
            return [scale, offset[0], offset[1]]
          })
        const before = await view()
        const box = (await comfyPage.page
          .locator('.omnivoice-instruction-builder-panel')
          .boundingBox())!

        await comfyPage.page.mouse.move(
          box.x + box.width / 2,
          box.y + box.height / 2
        )
        await comfyPage.page.mouse.wheel(0, -120)

        await expect.poll(view).not.toEqual(before)
      })

      test(`OmniVoiceInstructionBuilderNode${SUFFIX} drags a column past its panel until release`, async ({
        comfyPage
      }) => {
        await addPackNode(
          comfyPage,
          `OmniVoiceInstructionBuilderNode${SUFFIX}`,
          [120, 80]
        )
        const panel = comfyPage.page.locator(
          '.omnivoice-instruction-builder-panel'
        )
        const box = (await panel
          .getByRole('button', { name: 'CN', exact: true })
          .boundingBox())!
        const column = panel.locator('.ovib-language-column')
        const transform = () =>
          column.evaluate((element: HTMLElement) => element.style.transform)
        const { mouse } = comfyPage.page

        await mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await mouse.down()
        await mouse.move(box.x + 30, box.y + 600, { steps: 5 })
        await expect.poll(transform).not.toBe('translate(0px, 0px)')
        await mouse.up()
        const released = await transform()
        await mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
          steps: 5
        })

        expect(await transform()).toBe(released)
      })
    }
  )
}
