import assert from 'node:assert/strict'

import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe('Vue Float Widget', { tag: '@vue-nodes' }, () => {
  test.describe('Generate Text', () => {
    test.use({ initialSettings: { 'Comfy.Minimap.Visible': false } })

    test('hides trailing zeros on Generate Text once the setting is on', async ({
      comfyPage,
    }) => {
      const temperature = comfyPage.vueNodes.getInputNumberControls(
        comfyPage.vueNodes.getWidgetRowByLabel('Generate Text', 'temperature'),
      ).input
      const topP = comfyPage.vueNodes.getInputNumberControls(
        comfyPage.vueNodes.getWidgetRowByLabel('Generate Text', 'top_p'),
      ).input

      await test.step('Add a Generate Text node', async () => {
        await comfyPage.nodeOps.clearGraph()
        const { searchBoxV2 } = comfyPage
        await searchBoxV2.openByDoubleClickCanvas({ x: 260, y: 120 })
        await searchBoxV2.input.fill('Generate Text')
        await searchBoxV2.results
          .filter({ hasText: 'Generate Text' })
          .first()
          .click()
        await expect(searchBoxV2.dialog).toBeHidden()
        await comfyPage.page.mouse.click(260, 120)
        const [node] =
          await comfyPage.nodeOps.getNodeRefsByType('TextGenerateV2')
        await node.centerOnNode()
        await expect(temperature).toHaveValue('0.700000')
        await expect(topP).toHaveValue('0.95')
      })

      await test.step('Turn on Hide trailing zeros in float widgets', async () => {
        await comfyPage.settingDialog.open()
        await comfyPage.settingDialog.searchBox.fill('trailing zeros')
        await comfyPage.settingDialog.toggleBooleanSetting(
          'Comfy.TrimFloatTrailingZeros',
        )
        await expect
          .poll(() =>
            comfyPage.settings.getSetting('Comfy.TrimFloatTrailingZeros'),
          )
          .toBe(true)
        await comfyPage.settingDialog.close()
      })

      await test.step('Temperature shows 0.7 with no padding', async () => {
        const [node] =
          await comfyPage.nodeOps.getNodeRefsByType('TextGenerateV2')
        await node.centerOnNode()
        await expect(temperature).toHaveValue('0.7')
        await expect(topP).toHaveValue('0.95')
      })
    })
  })

  test.describe('Generate Text step sizes', () => {
    test.use({ initialSettings: { 'Comfy.Minimap.Visible': false } })

    test('pads each Generate Text input to the decimals of its step', async ({
      comfyPage,
    }) => {
      const controlsFor = (label: string) =>
        comfyPage.vueNodes.getInputNumberControls(
          comfyPage.vueNodes.getWidgetRowByLabel('Generate Text', label),
        )
      const temperature = controlsFor('temperature')
      const topP = controlsFor('top_p')
      const repetitionPenalty = controlsFor('repetition_penalty')

      await test.step('Add a Generate Text node', async () => {
        await comfyPage.nodeOps.clearGraph()
        const node = await comfyPage.nodeOps.addNode(
          'TextGenerateV2',
          {},
          { x: 0, y: 0 },
        )
        await node.centerOnNode()
        await expect(temperature.input).toHaveValue('0.700000')
        await expect(topP.input).toHaveValue('0.95')
      })

      await test.step('temperature by 0.000001 and top_p by 0.01', async () => {
        await temperature.incrementButton.click()
        await expect(temperature.input).toHaveValue('0.700001')
        await topP.incrementButton.click()
        await expect(topP.input).toHaveValue('0.96')
      })

      await test.step('Type 1.2 into temperature and repetition_penalty', async () => {
        await temperature.input.fill('1.2')
        await temperature.input.press('Enter')
        await expect(temperature.input).toHaveValue('1.200000')
        await repetitionPenalty.input.fill('1.2')
        await repetitionPenalty.input.press('Enter')
        await expect(repetitionPenalty.input).toHaveValue('1.20')
      })
    })
  })

  for (const type of ['slider', 'gradientslider'] as const) {
    test(`${type} retains a usable drag range`, async ({
      comfyPage,
      comfyMouse,
    }) => {
      await comfyPage.page.evaluate((widgetType) => {
        const node = window.app!.graph.nodes.find(
          (node) => node.type === 'KSampler',
        )!
        node.addWidget(widgetType, 'strength', 0.25, () => {}, {
          min: 0,
          max: 1,
          precision: 2,
        })
      }, type)
      const [node] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
      await node.centerOnNode()
      const slider = comfyPage.vueNodes
        .getWidgetRowByLabel('KSampler', 'strength')
        .getByRole('slider')
      await expect(slider).toHaveAttribute('aria-valuenow', '0.25')
      const box = (await slider.boundingBox())!
      await comfyMouse.dragAndDrop(
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        { x: box.x + 40, y: box.y + box.height / 2 },
        { steps: 10 },
      )
      await expect
        .poll(async () => Number(await slider.getAttribute('aria-valuenow')))
        .toBeGreaterThan(0.25)
      await expect
        .poll(async () => Number(await slider.getAttribute('aria-valuenow')))
        .toBeLessThan(1)
    })
  }

  test('steps the Float primitive by the increment its node definition declares', async ({
    comfyPage,
  }) => {
    const floatNode = await comfyPage.nodeOps.addNode(
      'PrimitiveFloat',
      {},
      { x: 400, y: 200 },
    )

    const valueWidget = comfyPage.vueNodes
      .getWidgetRowByLabel('Float', 'value')
      .first()
    const controls = comfyPage.vueNodes.getInputNumberControls(valueWidget)

    await expect(controls.input).toHaveValue('0.0')

    await controls.incrementButton.click()
    await expect(controls.input).toHaveValue('0.1')

    await controls.incrementButton.click()
    await expect(controls.input).toHaveValue('0.2')

    await controls.decrementButton.click()
    await expect(controls.input).toHaveValue('0.1')

    const graphWidget = await floatNode.getWidgetByName('value')
    await expect.poll(() => graphWidget.getValue()).toBe(0.1)
  })

  test.describe('Decimal stepping', () => {
    test.use({
      initialSettings: {
        'Comfy.TrimFloatTrailingZeros': false,
      },
    })

    test('exports exact values after typing, stepping and scrubbing', async ({
      comfyPage,
      comfyMouse,
    }) => {
      const floatNode = await comfyPage.nodeOps.addNode(
        'PrimitiveFloat',
        {},
        { x: 400, y: 200 },
      )
      await floatNode.centerOnNode()
      const row = comfyPage.vueNodes
        .getWidgetRowByLabel('Float', 'value')
        .first()
      const { input, incrementButton } =
        comfyPage.vueNodes.getInputNumberControls(row)
      const graphWidget = await floatNode.getWidgetByName('value')

      async function expectStoredValue(value: number) {
        await expect.poll(() => graphWidget.getValue()).toBe(value)
        const workflow = await comfyPage.workflow.getExportedWorkflow()
        const serialized = workflow.nodes.find(
          (node) => String(node.id) === floatNode.id,
        )
        expect(serialized?.widgets_values).toEqual([value])
      }

      await input.fill('0.2')
      await input.blur()
      await expectStoredValue(0.2)

      await incrementButton.click()
      await expect(input).toHaveValue('0.3')
      await expectStoredValue(0.3)

      await input.fill('0.1')
      await input.blur()
      await expectStoredValue(0.1)

      const label = row.getByText('value', { exact: true })
      const box = await label.boundingBox()
      assert(box, 'Float widget label has no bounding box')
      const start = {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2),
      }
      await comfyMouse.dragAndDrop(start, { x: start.x + 6, y: start.y })

      await expect(input).toHaveValue('0.7')
      await expectStoredValue(0.7)
    })
  })

  test('evaluates expression input using the widget precision', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('vueNodes/linked-int-widget')

    const cfgWidget = comfyPage.vueNodes
      .getWidgetRowByLabel('KSampler', 'cfg')
      .first()
    const { input } = comfyPage.vueNodes.getInputNumberControls(cfgWidget)

    await input.fill('2.1 + 1.23')
    await input.blur()

    await expect(input).toHaveValue('3.33')
  })

  test('increment and decrement buttons update the value', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('vueNodes/linked-int-widget')

    const cfgWidget = comfyPage.vueNodes
      .getWidgetRowByLabel('KSampler', 'cfg')
      .first()
    const controls = comfyPage.vueNodes.getInputNumberControls(cfgWidget)

    const initial = Number(await controls.input.inputValue())

    await controls.incrementButton.click()
    await expect
      .poll(async () => Number(await controls.input.inputValue()))
      .toBeGreaterThan(initial)
    const afterIncrement = Number(await controls.input.inputValue())

    await controls.decrementButton.click()
    await expect
      .poll(async () => Number(await controls.input.inputValue()))
      .toBeLessThan(afterIncrement)
  })

  test('keeps every typed digit and snaps the next step to the declared round', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('vueNodes/linked-int-widget')

    const cfgWidget = comfyPage.vueNodes
      .getWidgetRowByLabel('KSampler', 'cfg')
      .first()
    const controls = comfyPage.vueNodes.getInputNumberControls(cfgWidget)
    const [ksamplerNode] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
    const graphWidget = await ksamplerNode.getWidgetByName('cfg')

    await test.step('typed value keeps every digit', async () => {
      await controls.input.fill('7.123456')
      await controls.input.blur()
      await expect(controls.input).toHaveValue('7.123456')
      await expect.poll(() => graphWidget.getValue()).toBe(7.123456)
    })

    await test.step('increment snaps to round 0.01', async () => {
      await controls.incrementButton.click()
      await expect(controls.input).toHaveValue('7.22')
      await expect.poll(() => graphWidget.getValue()).toBe(7.22)
    })
  })

  test('persists value across a serialize and reload round-trip', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('vueNodes/linked-int-widget')

    const cfgWidget = comfyPage.vueNodes
      .getWidgetRowByLabel('KSampler', 'cfg')
      .first()
    const { input } = comfyPage.vueNodes.getInputNumberControls(cfgWidget)

    await input.fill('7.5')
    await input.blur()
    await expect(input).toHaveValue('7.50')

    const serialized = await comfyPage.workflow.getExportedWorkflow()
    await comfyPage.workflow.loadGraphData(serialized)

    const [ksamplerNode] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')

    const cfgWidgetAfterReload = await ksamplerNode.getWidgetByName('cfg')
    await expect.poll(() => cfgWidgetAfterReload.getValue()).toBe(7.5)

    await expect(input).toHaveValue('7.50')
  })

  test('slider thumb shows the grabbing cursor only while dragged', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('inputs/simple_slider')

    const node = comfyPage.vueNodes.getNodeByTitle('Simple Slider')
    const thumb = node.getByRole('slider')
    const { input } = comfyPage.vueNodes.getInputNumberControls(node)
    await expect(thumb).toHaveCSS('cursor', 'grab')
    const initial = Number(await input.inputValue())

    const box = await thumb.boundingBox()
    assert(box, 'Slider thumb has no bounding box')
    const { mouse } = comfyPage.page
    await mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await mouse.down()
    await mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, {
      steps: 5,
    })

    await expect(thumb).toHaveCSS('cursor', 'grabbing')
    await expect
      .poll(async () => Number(await input.inputValue()))
      .toBeGreaterThan(initial)

    await mouse.up()
    await expect(thumb).toHaveCSS('cursor', 'grab')
  })
})
