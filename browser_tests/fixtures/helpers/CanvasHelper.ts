import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { DefaultGraphPositions } from '@e2e/fixtures/constants/defaultGraphPositions'
import { TestIds } from '@e2e/fixtures/selectors'
import type { Position, Size } from '@e2e/fixtures/types'
import { heightOf } from '@e2e/fixtures/utils/locatorBox'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'

type NodeGeometry = {
  inputs: Point[]
  outputs: Point[]
  pos: Point
  size: Point
}

export async function waitForCanvasViewToSettle(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const { ds } = window.app!.canvas
        let previous = [ds.scale, ds.offset[0], ds.offset[1]]
        let stableFrames = 0

        const check = () => {
          const current = [ds.scale, ds.offset[0], ds.offset[1]]
          stableFrames = current.every(
            (value, index) => value === previous[index]
          )
            ? stableFrames + 1
            : 0
          previous = current
          if (stableFrames === 5) resolve(true)
          else requestAnimationFrame(check)
        }

        requestAnimationFrame(check)
      })
  )
}

export class CanvasHelper {
  readonly textareaWidgets: Locator

  constructor(
    private page: Page,
    private canvas: Locator
  ) {
    this.textareaWidgets = page.getByTestId('dom-widget-textarea')
  }

  async getMinimapRightInset(): Promise<number> {
    const canvasRight = await this.canvas.evaluate(
      (el) => el.getBoundingClientRect().right
    )
    const minimapRight = await this.page
      .getByTestId(TestIds.canvas.minimapContainer)
      .evaluate((el) => el.getBoundingClientRect().right)
    return canvasRight - minimapRight
  }

  async getNodesOutsideViewportCount(): Promise<number> {
    return this.page.evaluate(() => {
      const app = window.app!
      const view = app.canvas.canvas.getBoundingClientRect()
      return app.graph.nodes.filter((node) => {
        const bounds = node.getBounding()
        const [left, top] = app.canvasPosToClientPos([bounds[0], bounds[1]])
        const [right, bottom] = app.canvasPosToClientPos([
          bounds[0] + bounds[2],
          bounds[1] + bounds[3]
        ])
        return (
          left < view.left ||
          top < view.top ||
          right > view.right ||
          bottom > view.bottom
        )
      }).length
    })
  }

  async zoom(deltaY: number, steps: number = 1): Promise<void> {
    await this.page.mouse.move(10, 10)
    for (let i = 0; i < steps; i++) {
      await this.page.mouse.wheel(0, deltaY)
    }
    await nextFrame(this.page)
  }

  async pan(offset: Position, safeSpot?: Position): Promise<void> {
    safeSpot = safeSpot || { x: 10, y: 10 }
    await this.page.mouse.move(safeSpot.x, safeSpot.y)
    await this.page.mouse.down()
    await this.page.mouse.move(offset.x + safeSpot.x, offset.y + safeSpot.y)
    await this.page.mouse.up()
    await nextFrame(this.page)
  }

  async panWithTouch(
    offset: Position,
    safeSpot?: Position,
    steps: number = 1
  ): Promise<void> {
    if (!Number.isInteger(steps) || steps <= 0) {
      throw new RangeError('steps must be a finite positive integer')
    }
    safeSpot = safeSpot || { x: 10, y: 10 }
    const client = await this.page.context().newCDPSession(this.page)
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [safeSpot]
    })
    for (let step = 1; step <= steps; step++) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: safeSpot.x + (offset.x * step) / steps,
            y: safeSpot.y + (offset.y * step) / steps
          }
        ]
      })
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: []
    })
    await nextFrame(this.page)
  }

  async rightClick(x: number = 10, y: number = 10): Promise<void> {
    await this.page.mouse.click(x, y, { button: 'right' })
    await nextFrame(this.page)
  }

  async doubleClick(): Promise<void> {
    await this.page.mouse.dblclick(10, 10, { delay: 5 })
    await nextFrame(this.page)
  }

  async click(position: Position): Promise<void> {
    await this.canvas.click({ position })
    await nextFrame(this.page)
  }

  /**
   * Convert a canvas-element-relative position to absolute page coordinates.
   * Use with `page.mouse` APIs when Vue DOM overlays above the canvas would
   * cause Playwright's actionability check to fail on the canvas locator.
   */
  async toAbsolute(position: Position): Promise<Position> {
    const box = await this.canvas.boundingBox()
    if (!box) throw new Error('Canvas bounding box not available')
    return { x: box.x + position.x, y: box.y + position.y }
  }

  /**
   * Click at canvas-element-relative coordinates using `page.mouse.click()`.
   * Bypasses Playwright's actionability checks on the canvas locator, which
   * can fail when Vue-rendered DOM nodes overlay the `<canvas>` element.
   */
  async mouseClickAt(
    position: Position,
    options?: {
      button?: 'left' | 'right' | 'middle'
      modifiers?: ('Shift' | 'Control' | 'Alt' | 'Meta')[]
    }
  ): Promise<void> {
    const abs = await this.toAbsolute(position)
    const modifiers = options?.modifiers ?? []
    for (const mod of modifiers) await this.page.keyboard.down(mod)
    try {
      await this.page.mouse.click(abs.x, abs.y, {
        button: options?.button
      })
    } finally {
      for (const mod of modifiers) await this.page.keyboard.up(mod)
    }
    await nextFrame(this.page)
  }

  /**
   * Double-click at canvas-element-relative coordinates using `page.mouse`.
   */
  async mouseDblclickAt(position: Position): Promise<void> {
    const abs = await this.toAbsolute(position)
    await this.page.mouse.dblclick(abs.x, abs.y, { delay: 5 })
    await nextFrame(this.page)
  }

  async clickEmptySpace(): Promise<void> {
    await this.canvas.click({ position: DefaultGraphPositions.emptySpaceClick })
    await nextFrame(this.page)
  }

  async dragAndDrop(source: Position, target: Position): Promise<void> {
    await this.page.mouse.move(source.x, source.y)
    await this.page.mouse.down()
    await this.page.mouse.move(target.x, target.y, { steps: 20 })
    await this.page.mouse.up()
    await nextFrame(this.page)
  }

  async moveMouseToEmptyArea(): Promise<void> {
    const box = await this.canvas.boundingBox()
    if (!box) throw new Error('Canvas has no bounding box')
    await this.page.mouse.move(box.x + box.width - 2, box.y + box.height - 2)
  }

  async isReadOnly(): Promise<boolean> {
    return this.page.evaluate(() => {
      return window.app!.canvas.state.readOnly
    })
  }

  async getScale(): Promise<number> {
    return this.page.evaluate(() => {
      return window.app!.canvas.ds.scale
    })
  }

  /** The locator's rendered height in graph units, or a negative value while it has no box. */
  async graphHeightOf(locator: Locator): Promise<number> {
    return (await heightOf(locator)) / (await this.getScale())
  }

  async setScale(scale: number): Promise<void> {
    await this.page.evaluate((s) => {
      window.app!.canvas.ds.scale = s
    }, scale)
    await nextFrame(this.page)
  }

  /** Set the zoom and pan so the graph-space point sits at the canvas center. */
  async centerOn(scale: number, center: Position): Promise<void> {
    await this.page.evaluate(
      ([nextScale, { x, y }]) => {
        const canvas = window.app!.canvas
        const bounds = canvas.canvas.getBoundingClientRect()
        canvas.ds.scale = nextScale
        canvas.ds.offset = [
          bounds.width / 2 / nextScale - x,
          bounds.height / 2 / nextScale - y
        ]
        canvas.setDirty(true, true)
      },
      [scale, center] as const
    )
    await nextFrame(this.page)
  }

  async getOffset(): Promise<Point> {
    return this.page.evaluate(() => [...window.app!.canvas.ds.offset] as Point)
  }

  async getNavigationWidgetHitTargets() {
    return this.textareaWidgets.evaluateAll((elements) => {
      const canvas = window.app!.canvas.canvas.getBoundingClientRect()
      return elements.map((element) => {
        const rect = element.getBoundingClientRect()
        const left = Math.max(rect.left, canvas.left)
        const right = Math.min(rect.right, canvas.right)
        const top = Math.max(rect.top, canvas.top)
        const bottom = Math.min(rect.bottom, canvas.bottom)
        return {
          visible: element.checkVisibility(),
          leftClipped: rect.left < canvas.left,
          hits: [0.25, 0.75].map((fraction) =>
            document
              .elementsFromPoint(
                left + (right - left) * fraction,
                (top + bottom) / 2
              )
              .includes(element)
          )
        }
      })
    })
  }

  async snapshotNavigation() {
    await this.waitForViewToSettle()
    const prompts = await this.textareaWidgets.evaluateAll((elements) =>
      elements.map((element) => {
        if (!(element instanceof HTMLTextAreaElement))
          throw new Error('Expected a prompt textarea')
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x, y, width, height, value: element.value }
      })
    )
    return this.page.evaluate((prompts) => {
      const { canvas, graph } = window.app!
      const element = canvas.canvas
      const rect = element.getBoundingClientRect()
      const context = element.getContext('2d')!
      const dpr = element.width / rect.width
      const { scale, offset } = canvas.ds
      const samples = graph.nodes.flatMap((node) =>
        [
          [8, -16],
          [node.size[0] - 8, -16],
          [8, 34],
          [node.size[0] - 8, 34]
        ].flatMap(([dx, dy]) => {
          const x = (node.pos[0] + dx + offset[0]) * scale
          const y = (node.pos[1] + dy + offset[1]) * scale
          if (x < 3 || y < 3 || x > rect.width - 3 || y > rect.height - 3)
            return []
          return [
            {
              x: x + rect.left,
              y: y + rect.top,
              rgba: Array.from(
                context.getImageData(
                  Math.round(x * dpr),
                  Math.round(y * dpr),
                  1,
                  1
                ).data
              )
            }
          ]
        })
      )
      return {
        scale,
        offset: [...offset],
        left: rect.left,
        top: rect.top,
        selected: Object.keys(canvas.selected_nodes).sort(),
        nodes: graph.nodes.map((node) => ({
          id: node.id,
          pos: [...node.pos],
          size: [...node.size]
        })),
        prompts,
        samples
      }
    }, prompts)
  }

  async expectNavigationTransform(
    before: Awaited<ReturnType<CanvasHelper['snapshotNavigation']>>,
    {
      ratio = 1,
      pan = [0, 0],
      anchor = [before.left, before.top]
    }: {
      ratio?: number
      pan?: Point
      anchor?: Point
    }
  ): Promise<void> {
    await expect(async () => {
      const after = await this.snapshotNavigation()
      expect(after.scale, 'Zoom ratio').toBeCloseTo(before.scale * ratio, 5)
      expect(
        after.offset[0],
        'Horizontal displacement and zoom anchor'
      ).toBeCloseTo(
        before.offset[0] +
          ((anchor[0] - before.left) / before.scale) * (1 / ratio - 1) +
          pan[0] / (before.scale * ratio),
        4
      )
      expect(
        after.offset[1],
        'Vertical displacement and zoom anchor'
      ).toBeCloseTo(
        before.offset[1] +
          ((anchor[1] - before.top) / before.scale) * (1 / ratio - 1) +
          pan[1] / (before.scale * ratio),
        4
      )
      expect(after.nodes, 'Navigation must not move or resize nodes').toEqual(
        before.nodes
      )
      expect(after.selected, 'Navigation preserves selection').toEqual(
        before.selected
      )
      expect(before.prompts).toHaveLength(2)
      expect(after.prompts).toHaveLength(2)
      after.prompts.forEach((prompt, index) => {
        const previous = before.prompts[index]
        expect(prompt.x, 'Prompt horizontal placement').toBeCloseTo(
          anchor[0] + (previous.x - anchor[0]) * ratio + pan[0],
          0
        )
        expect(prompt.y, 'Prompt vertical placement').toBeCloseTo(
          anchor[1] + (previous.y - anchor[1]) * ratio + pan[1],
          0
        )
        expect(prompt.width, 'Prompt width').toBeCloseTo(
          previous.width * ratio,
          0
        )
        expect(prompt.height, 'Prompt height').toBeCloseTo(
          previous.height * ratio,
          0
        )
        expect(prompt.value, 'Prompt text is preserved').toBe(previous.value)
      })
      const samples = await this.page.evaluate(
        ({ samples, ratio, pan, anchor }) => {
          const element = window.app!.canvas.canvas
          const rect = element.getBoundingClientRect()
          const context = element.getContext('2d')!
          const dpr = element.width / rect.width
          return samples.flatMap((sample) => {
            const x =
              anchor[0] + (sample.x - anchor[0]) * ratio + pan[0] - rect.left
            const y =
              anchor[1] + (sample.y - anchor[1]) * ratio + pan[1] - rect.top
            if (x < 3 || y < 3 || x > rect.width - 3 || y > rect.height - 3)
              return []
            const actual = Array.from(
              context.getImageData(
                Math.round(x * dpr),
                Math.round(y * dpr),
                1,
                1
              ).data
            )
            return [{ x, y, expected: sample.rgba, actual }]
          })
        },
        { samples: before.samples, ratio, pan, anchor }
      )
      expect(samples.length, 'Visible canvas samples').toBeGreaterThan(3)
      expect(
        samples.filter(({ expected, actual }) =>
          actual.some((value, index) => Math.abs(value - expected[index]) > 2)
        ),
        'Canvas pixels follow the gesture independently of transform state'
      ).toEqual([])
    }).toPass({ timeout: 5_000 })
  }

  async setOffset(offset: Point): Promise<void> {
    await this.page.evaluate((offset) => {
      const canvas = window.app!.canvas
      canvas.ds.offset = offset
      canvas.setDirty(true, true)
    }, offset)
    await nextFrame(this.page)
  }

  async getElementWidth(): Promise<number> {
    return this.page.evaluate(() => window.app!.canvasEl.width)
  }

  async getVisibleNodeCount(): Promise<number> {
    return this.page.evaluate(() => {
      const { canvas } = window.app!
      if (!canvas.graph) return 0
      canvas.ds.computeVisibleArea(canvas.viewport)
      return canvas.graph.nodes.filter((node) =>
        canvas.ds.visible_area.overlaps(node.boundingRect)
      ).length
    })
  }

  /** Whether part of the node shows on the canvas outside the area `cover` overlays. */
  async isNodeInView(nodeId: NodeId, cover: Locator): Promise<boolean> {
    const covered = await cover.boundingBox()
    return this.page.evaluate(
      ({ id, covered }) => {
        const { canvas } = window.app!
        const node = canvas.graph?.getNodeById(id)
        if (!node) return false
        const [x, y, width, height] = node.boundingRect
        const [left, top] = canvas.ds.convertOffsetToCanvas([x, y])
        const [right, bottom] = canvas.ds.convertOffsetToCanvas([
          x + width,
          y + height
        ])
        const frame = canvas.canvas.getBoundingClientRect()
        const shown = {
          left: Math.max(left + frame.left, frame.left),
          top: Math.max(top + frame.top, frame.top),
          right: Math.min(right + frame.left, frame.right),
          bottom: Math.min(bottom + frame.top, frame.bottom)
        }
        if (shown.left >= shown.right || shown.top >= shown.bottom) return false
        return !(
          covered &&
          covered.x <= shown.left &&
          covered.y <= shown.top &&
          covered.x + covered.width >= shown.right &&
          covered.y + covered.height >= shown.bottom
        )
      },
      { id: nodeId, covered }
    )
  }

  async waitForViewToSettle(): Promise<void> {
    await waitForCanvasViewToSettle(this.page)
  }

  async getNodeTitleHeight(): Promise<number> {
    return this.page.evaluate(() => window.LiteGraph!.NODE_TITLE_HEIGHT)
  }

  /**
   * Hold `Control+Shift` and drag from `from` to `to` using page-absolute
   * coordinates.
   */
  async ctrlShiftDrag(from: Position, to: Position): Promise<void> {
    await this.page.keyboard.down('Control')
    await this.page.keyboard.down('Shift')
    await this.dragAndDrop(from, to)
    await this.page.keyboard.up('Shift')
    await this.page.keyboard.up('Control')
  }

  /** Hold `Shift` and drag from `from` to `to` using page-absolute coordinates. */
  async shiftDrag(from: Position, to: Position): Promise<void> {
    await this.page.keyboard.down('Shift')
    await this.dragAndDrop(from, to)
    await this.page.keyboard.up('Shift')
  }

  async convertOffsetToCanvas(
    pos: [number, number]
  ): Promise<[number, number]> {
    return this.page.evaluate((pos) => {
      return window.app!.canvas.ds.convertOffsetToCanvas(pos)
    }, pos)
  }

  async canvasPosToClientPos(pos: [number, number]): Promise<Position> {
    const [x, y] = await this.page.evaluate(
      (pos) => window.app!.canvasPosToClientPos(pos),
      pos
    )
    return { x, y }
  }

  async getGroupBounds(title: string): Promise<Position & Size> {
    const bounds = await this.page.evaluate((title) => {
      const group = window.app!.canvas.graph!.groups.find(
        (g) => g.title === title
      )
      if (!group) return null
      const [x, y, width, height] = group.boundingRect
      return { x, y, width, height }
    }, title)
    if (!bounds) throw new Error(`Group "${title}" not found`)
    return bounds
  }

  async getNodeCenterByTitle(title: string): Promise<Position | null> {
    return this.page.evaluate((title) => {
      const app = window.app!
      const node = app.graph.nodes.find(
        (n: { title: string }) => n.title === title
      )
      if (!node) return null

      const centerX = node.pos[0] + node.size[0] / 2
      const centerY = node.pos[1] + node.size[1] / 2
      const [clientX, clientY] = app.canvasPosToClientPos([centerX, centerY])
      return { x: clientX, y: clientY }
    }, title)
  }

  async getNodeGeometry(nodeId: NodeId): Promise<NodeGeometry> {
    return this.page.evaluate((id): NodeGeometry => {
      const node = window.app?.canvas.graph?.getNodeById(id)
      if (!node) throw new Error(`Node ${id} not found`)

      return {
        pos: [node.pos[0], node.pos[1]],
        size: [node.size[0], node.size[1]],
        inputs: node.inputs.map((_, i) => node.getInputPos(i)),
        outputs: node.outputs.map((_, i) => node.getOutputPos(i))
      }
    }, nodeId)
  }

  expectSlotsTrackedNode(after: NodeGeometry, before: NodeGeometry): void {
    const dx = after.pos[0] - before.pos[0]
    const dy = after.pos[1] - before.pos[1]
    expect(Math.abs(dx) + Math.abs(dy), 'drag moved the node').toBeGreaterThan(
      1
    )

    const beforeSlots = [...before.inputs, ...before.outputs]
    const afterSlots = [...after.inputs, ...after.outputs]
    expect(afterSlots, 'slot count after drag').toHaveLength(beforeSlots.length)
    afterSlots.forEach(([x, y], i) => {
      expect(x, `slot ${i} x tracked the node`).toBeCloseTo(
        beforeSlots[i][0] + dx,
        0
      )
      expect(y, `slot ${i} y tracked the node`).toBeCloseTo(
        beforeSlots[i][1] + dy,
        0
      )
    })
  }

  expectNodeGeometryPreserved(
    actual: NodeGeometry,
    reference: NodeGeometry,
    label: string
  ): void {
    expect(actual.pos[0], `${label}: x`).toBeCloseTo(reference.pos[0], 0)
    expect(actual.pos[1], `${label}: y`).toBeCloseTo(reference.pos[1], 0)
    expect(actual.size, `${label}: size`).toEqual(reference.size)

    const referenceSlots = [...reference.inputs, ...reference.outputs]
    const actualSlots = [...actual.inputs, ...actual.outputs]
    expect(actualSlots, `${label}: slot count`).toHaveLength(
      referenceSlots.length
    )
    actualSlots.forEach(([x, y], i) => {
      expect(x, `${label}: slot ${i} x`).toBeCloseTo(referenceSlots[i][0], 0)
      expect(y, `${label}: slot ${i} y`).toBeCloseTo(referenceSlots[i][1], 0)
    })
  }

  expectSlotsOnNode(geometry: NodeGeometry, label: string): void {
    const [x, y] = geometry.pos
    const [width, height] = geometry.size
    const slots = [...geometry.inputs, ...geometry.outputs]

    slots.forEach(([slotX, slotY], i) => {
      expect(slotX, `${label}: slot ${i} x within node`).toBeGreaterThanOrEqual(
        x - 20
      )
      expect(slotX, `${label}: slot ${i} x within node`).toBeLessThanOrEqual(
        x + width + 20
      )
      expect(slotY, `${label}: slot ${i} y within node`).toBeGreaterThanOrEqual(
        y - 50
      )
      expect(slotY, `${label}: slot ${i} y within node`).toBeLessThanOrEqual(
        y + height + 20
      )
    })
  }

  async expectRootReroutePositions(
    expectedReroutes: Record<RerouteId, Position>
  ): Promise<void> {
    await expect(async () => {
      const reroutes = await this.page.evaluate(() => {
        const graph = window.app!.canvas.graph?.rootGraph
        if (!graph) throw new Error('Graph not available')
        return [...graph.reroutes.values()].map((reroute) => ({
          id: reroute.id,
          x: reroute.pos[0],
          y: reroute.pos[1]
        }))
      })

      expect(reroutes).toHaveLength(Object.keys(expectedReroutes).length)
      for (const reroute of reroutes) {
        if (!(reroute.id in expectedReroutes)) {
          throw new Error(`Unexpected reroute ${reroute.id}`)
        }
        const expected = expectedReroutes[reroute.id]
        expect(reroute.x).toBeCloseTo(expected.x, 1)
        expect(reroute.y).toBeCloseTo(expected.y, 1)
      }
    }).toPass({ timeout: 5000 })
  }

  async getGroupPosition(title: string): Promise<Position> {
    const pos = await this.page.evaluate((title) => {
      const groups = window.app!.graph.groups
      const group = groups.find((g: { title: string }) => g.title === title)
      if (!group) return null
      return { x: group.pos[0], y: group.pos[1] }
    }, title)
    if (!pos) throw new Error(`Group "${title}" not found`)
    return pos
  }

  async dragGroup(options: {
    name: string
    deltaX: number
    deltaY: number
  }): Promise<void> {
    const { name, deltaX, deltaY } = options
    const screenPos = await this.page.evaluate((title) => {
      const app = window.app!
      const groups = app.graph.groups
      const group = groups.find((g: { title: string }) => g.title === title)
      if (!group) return null
      const clientPos = app.canvasPosToClientPos([
        group.pos[0] + 50,
        group.pos[1] + 15
      ])
      return { x: clientPos[0], y: clientPos[1] }
    }, name)
    if (!screenPos) throw new Error(`Group "${name}" not found`)

    await this.dragAndDrop(screenPos, {
      x: screenPos.x + deltaX,
      y: screenPos.y + deltaY
    })
  }

  /**
   * Pan the canvas back and forth in a sweep pattern using middle-mouse drag.
   * Each step advances one animation frame, giving per-frame measurement
   * granularity for performance tests.
   */
  async panSweep(options?: {
    steps?: number
    dx?: number
    dy?: number
  }): Promise<void> {
    const { steps = 120, dx = 8, dy = 3 } = options ?? {}
    const box = await this.canvas.boundingBox()
    if (!box) throw new Error('Canvas bounding box not available')

    const centerX = box.x + box.width / 2
    const centerY = box.y + box.height / 2
    await this.page.mouse.move(centerX, centerY)
    await this.page.mouse.down({ button: 'middle' })

    // Sweep forward
    for (let i = 0; i < steps; i++) {
      await this.page.mouse.move(centerX + i * dx, centerY + i * dy)
      await nextFrame(this.page)
    }
    // Sweep back
    for (let i = steps; i > 0; i--) {
      await this.page.mouse.move(centerX + i * dx, centerY + i * dy)
      await nextFrame(this.page)
    }

    await this.page.mouse.up({ button: 'middle' })
  }

  async disconnectEdge(
    options: { modifiers?: ('Shift' | 'Control' | 'Alt' | 'Meta')[] } = {}
  ): Promise<void> {
    const { modifiers = [] } = options
    for (const mod of modifiers) await this.page.keyboard.down(mod)
    try {
      await this.dragAndDrop(
        DefaultGraphPositions.clipTextEncodeNode1InputSlot,
        DefaultGraphPositions.emptySpace
      )
    } finally {
      for (const mod of modifiers) await this.page.keyboard.up(mod)
    }
  }

  async middleClick(position: Position): Promise<void> {
    await this.mouseClickAt(position, { button: 'middle' })
  }

  async dblclickGroupTitle(title: string): Promise<void> {
    const clientPos = await this.page.evaluate((targetTitle) => {
      const groups = window.app!.canvas.graph?.groups ?? []
      const group = groups.find(
        (g: { title: string }) => g.title === targetTitle
      )
      if (!group) return null
      const cx = group.pos[0] + group.size[0] / 2
      const cy = group.pos[1] + group.titleHeight / 2
      return window.app!.canvasPosToClientPos([cx, cy])
    }, title)
    if (!clientPos) throw new Error(`Group "${title}" not found`)
    await this.page.mouse.dblclick(clientPos[0], clientPos[1], { delay: 5 })
    await nextFrame(this.page)
  }

  async connectEdge(options: { reverse?: boolean } = {}): Promise<void> {
    const { reverse = false } = options
    const start = reverse
      ? DefaultGraphPositions.clipTextEncodeNode1InputSlot
      : DefaultGraphPositions.loadCheckpointNodeClipOutputSlot
    const end = reverse
      ? DefaultGraphPositions.loadCheckpointNodeClipOutputSlot
      : DefaultGraphPositions.clipTextEncodeNode1InputSlot

    await this.dragAndDrop(start, end)
  }
}
