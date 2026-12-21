import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

test.describe(
  'Plain legacy widgets',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    test('renders widgets added through legacy APIs and direct mutation', async ({
      comfyPage,
    }) => {
      const nodeId = toNodeId(
        await comfyPage.page.evaluate(() => {
          const node = window.LiteGraph!.createNode(
            'DevToolsNodeWithLegacyWidget',
            undefined,
            { pos: [400, 200] },
          )!
          window.app!.graph.add(node)
          node.addCustomWidget({
            name: 'after_attach',
            type: 'legacy_test',
            value: 0,
            options: {},
            y: 0,
            draw() {},
          })
          node.widgets!.push({
            name: 'direct_push',
            type: 'legacy_test',
            value: 0,
            options: {},
            y: 0,
            draw() {},
          })
          return String(node.id)
        }),
      )

      await expect
        .poll(() =>
          comfyPage.page.evaluate((id) => {
            const node = window.app!.graph.getNodeById(id)
            return (
              node?.widgets?.filter((widget) =>
                ['legacy_widget', 'after_attach', 'direct_push'].includes(
                  widget.name,
                ),
              ).length ?? 0
            )
          }, nodeId),
        )
        .toBe(3)

      const node = comfyPage.vueNodes.getNodeLocator(nodeId)
      await expect(
        node.getByTestId(TestIds.widgets.widget).locator('canvas'),
      ).toHaveCount(3)
    })

    test('repaints when a legacy widget mutates its value and marks the canvas dirty', async ({
      comfyPage,
    }) => {
      const legacyNode = await comfyPage.nodeOps.addNode(
        'DevToolsNodeWithLegacyWidget',
        undefined,
        { x: 400, y: 200 },
      )
      const node = comfyPage.vueNodes.getNodeLocator(legacyNode.id)
      const canvas = node.getByTestId(TestIds.widgets.legacyCanvas)
      const hitArea = node.getByTestId(TestIds.widgets.legacyHitArea)
      await expect(canvas).toBeVisible()

      const insideFillCorner = { x: 48, y: 20 }
      const readFillPixel = () =>
        canvas.evaluate((element: HTMLCanvasElement, { x, y }) => {
          const { data } = element.getContext('2d')!.getImageData(x, y, 1, 1)
          return Array.from(data).join(',')
        }, insideFillCorner)
      const green = '119,255,119,255'
      const blue = '119,119,255,255'
      const red = '255,119,119,255'
      await expect.poll(readFillPixel).toBe(green)

      await test.step('click through the legacy mouse handler', async () => {
        const box = await requireBoundingBox(hitArea)
        await hitArea.click({ position: { x: 20, y: box.height / 2 } })
        await expect.poll(readFillPixel).toBe(blue)
      })

      await test.step('mutate the value outside any pointer event', async () => {
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          const widget = node.widgets!.find(
            (widget) => widget.name === 'legacy_widget',
          )!
          widget.value = 1
          node.setDirtyCanvas(true)
        }, legacyNode.id)
        await expect.poll(readFillPixel).toBe(red)
      })
    })

    test('spans the legacy widget across the node width, including after a resize', async ({
      comfyPage,
    }) => {
      const legacyNode = await comfyPage.nodeOps.addNode(
        'DevToolsNodeWithLegacyWidget',
        undefined,
        { x: 400, y: 200 },
      )
      const node = new VueNodeFixture(
        comfyPage.vueNodes.getNodeLocator(legacyNode.id),
      )
      const hitArea = node.root.getByTestId(TestIds.widgets.legacyHitArea)
      await expect(hitArea).toBeVisible()

      const widthDrift = () =>
        hitArea.evaluate((element, nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          const expected = node.size[0] * window.app!.canvas.ds.scale
          return element.getBoundingClientRect().width - expected
        }, legacyNode.id)

      await expect.poll(widthDrift).toBeCloseTo(0, 0)

      const { width: initialWidth } = await requireBoundingBox(hitArea)
      await node.resizeFromCorner('SE', 120, 0)
      await comfyPage.nextFrame()

      await expect
        .poll(async () => (await hitArea.boundingBox())?.width ?? 0)
        .toBeGreaterThan(initialWidth + 100)
      await expect.poll(widthDrift).toBeCloseTo(0, 0)
    })

    test('ignores right clicks while left clicks still reach the widget', async ({
      comfyPage,
    }) => {
      const legacyNode = await comfyPage.nodeOps.addNode(
        'DevToolsNodeWithLegacyWidget',
        undefined,
        { x: 400, y: 200 },
      )
      const hitArea = comfyPage.vueNodes
        .getNodeLocator(legacyNode.id)
        .getByTestId(TestIds.widgets.legacyHitArea)
      await expect(hitArea).toBeVisible()
      const { height } = await requireBoundingBox(hitArea)
      const widget = await legacyNode.getWidget(0)
      expect(await widget.getValue()).toBe(0)

      await hitArea.click({
        button: 'right',
        position: { x: 20, y: height / 2 },
      })
      await comfyPage.nextFrame()
      expect(await widget.getValue()).toBe(0)

      await hitArea.click({ position: { x: 20, y: height / 2 } })
      await expect.poll(() => widget.getValue()).toBe(-1)
    })

    test('shows the widget hint on a touch long press', async ({
      comfyPage,
    }) => {
      await comfyPage.settings.setSetting('Comfy.EnableTooltips', true)
      const legacyNode = await comfyPage.nodeOps.addNode(
        'DevToolsNodeWithLegacyWidget',
        undefined,
        { x: 400, y: 200 },
      )
      await comfyPage.page.evaluate((id) => {
        const widget = window.app?.graph.getNodeById(id)?.widgets?.[0]
        if (!widget) throw new Error(`node ${id} has no widget`)
        widget.tooltip = 'legacy widget hint'
      }, legacyNode.id)
      const hitArea = comfyPage.vueNodes
        .getNodeLocator(legacyNode.id)
        .getByTestId(TestIds.widgets.legacyHitArea)
      await expect(hitArea).toBeVisible()
      const box = await requireBoundingBox(hitArea)
      const client = await comfyPage.page
        .context()
        .newCDPSession(comfyPage.page)

      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: box.x + 30, y: box.y + box.height / 2 }],
      })

      await expect(
        comfyPage.page.getByText('legacy widget hint', { exact: true }),
      ).toBeVisible()
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      })
    })
  },
)

test('@vue-nodes In App Mode, widget width updates with panel size', async ({
  comfyPage,
}) => {
  let legacyNodeId = toNodeId(10)

  await test.step('setup', async () => {
    const legacyNode = await comfyPage.nodeOps.addNode(
      'DevToolsNodeWithLegacyWidget',
      undefined,
      {
        x: 0,
        y: 0,
      },
    )
    legacyNodeId = legacyNode.id
    await comfyPage.appMode.enterAppModeWithInputs([
      [String(legacyNodeId), 'legacy_widget'],
    ])
  })

  const getRenderedWidth = async () =>
    (
      await comfyPage.appMode.linearWidgets
        .getByTestId(TestIds.widgets.legacyHitArea)
        .boundingBox()
    )?.width ?? 0
  const getWidgetWidth = () =>
    comfyPage.page.evaluate((nodeId) => {
      const widget = window
        .app!.rootGraph.getNodeById(nodeId)
        ?.widgets?.find((widget) => widget.name === 'legacy_widget')
      return widget?.width ?? 0
    }, legacyNodeId)

  await test.step('Mouse clicks resolve to button regions', async () => {
    const legacyWidget = comfyPage.appMode.linearWidgets.getByTestId(
      TestIds.widgets.legacyHitArea,
    )
    await expect(legacyWidget).toBeVisible()
    const { width, height } = await requireBoundingBox(legacyWidget)

    const nodeRef = await comfyPage.nodeOps.getNodeRefById(legacyNodeId)
    const legacyWidgetRef = await nodeRef.getWidget(0)
    expect(await legacyWidgetRef.getValue()).toBe(0)
    await legacyWidget.click({ position: { x: 20, y: height / 2 } })
    await expect.poll(() => legacyWidgetRef.getValue()).toBe(-1)
    await legacyWidget.click({ position: { x: width - 20, y: height / 2 } })
    await expect.poll(() => legacyWidgetRef.getValue()).toBe(0)
  })

  await test.step('Resize to update width', async () => {
    await expect.poll(getRenderedWidth).toBeGreaterThan(0)
    await expect.poll(getWidgetWidth).toBeGreaterThan(0)
    const initialRenderedWidth = await getRenderedWidth()
    const initialWidgetWidth = await getWidgetWidth()

    await expect(comfyPage.appMode.rightPanelResizeHandle).toBeVisible()
    await comfyPage.appMode.resizeRightPanelBy(-200)
    await expect.poll(getRenderedWidth).toBeGreaterThan(initialRenderedWidth)
    await expect.poll(getWidgetWidth).toBeGreaterThan(initialWidgetWidth)
    const intermediateRenderedWidth = await getRenderedWidth()
    const intermediateWidgetWidth = await getWidgetWidth()

    await comfyPage.appMode.resizeRightPanelBy(100)
    await expect.poll(getRenderedWidth).toBeLessThan(intermediateRenderedWidth)
    await expect.poll(getWidgetWidth).toBeLessThan(intermediateWidgetWidth)
  })
})

test('@vue-nodes In App Mode, a legacy widget does not scroll the inputs sideways', async ({
  comfyPage,
}) => {
  const legacyNode = await comfyPage.nodeOps.addNode(
    'DevToolsNodeWithLegacyWidget',
    undefined,
    { x: 0, y: 0 },
  )
  await comfyPage.appMode.enterAppModeWithInputs([
    [String(legacyNode.id), 'legacy_widget'],
  ])
  const widgetRow = comfyPage.appMode.linearWidgets
    .getByTestId(TestIds.widgets.widget)
    .first()
  await expect(widgetRow).toBeVisible()
  await widgetRow.hover()
  await comfyPage.nextFrame()

  await comfyPage.page.mouse.wheel(40, 0)
  await comfyPage.nextFrame()

  expect(
    await comfyPage.appMode.linearWidgets.evaluate((el) => el.scrollLeft),
  ).toBe(0)
})
