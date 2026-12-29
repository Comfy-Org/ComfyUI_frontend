import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { findCenterNodeGrip } from '@e2e/fixtures/helpers/PanZoomPerfHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import type { Position } from '@e2e/fixtures/types'
import { nodeGraphPosition } from '@e2e/fixtures/utils/nodeGraphPosition'
import { expect } from '@playwright/test'

const GESTURES = 8
const PAUSE_MS = 600
const STEP_GAP_MS = 60
const FLICK_NOTCHES = 4
const NOTCH_DELTA = 100
const PAN_FLICK_STEPS = 4
const PAN_FLICK_DISTANCE = 30
const NUDGE_STEPS = 4
const NUDGE_DISTANCE = 12
const SELECT_START = { left: 0.5, top: 0.5, margin: 80 }
const BOX_START = { left: 0.1, top: 0.25, margin: 8 }
const BOX_END = { left: 0.75, top: 0.75 }
const BOX_STEPS = 10
const HOVER_STEPS = 40
const HOVER_STEPS_PER_PAUSE = 8

function wait(comfyPage: ComfyPage, ms: number) {
  return comfyPage.page.evaluate(
    (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
    ms,
  )
}

async function canvasPoint(
  comfyPage: ComfyPage,
  { left, top }: { left: number; top: number },
) {
  const box = await comfyPage.canvas.boundingBox()
  if (!box) throw new Error('Canvas bounding box not available')
  return { x: box.x + box.width * left, y: box.y + box.height * top }
}

function canvasCenter(comfyPage: ComfyPage) {
  return canvasPoint(comfyPage, { left: 0.5, top: 0.5 })
}

function readView(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => {
    const { ds, zoom_speed } = window.app!.canvas
    return {
      scale: ds.scale,
      x: ds.offset[0],
      y: ds.offset[1],
      zoomSpeed: zoom_speed,
    }
  })
}

function selectedCount(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => window.app!.canvas.selectedItems.size)
}

function expectSteps(values: number[], steps: number[], digits: number) {
  expect(values).toHaveLength(steps.length + 1)
  steps.forEach((step, index) =>
    expect(values[index + 1] - values[index]).toBeCloseTo(step, digits),
  )
}

function expectZoomSteps(
  scales: number[],
  zoomSpeed: number,
  notches: number[],
) {
  expect(zoomSpeed).toBeGreaterThan(1)
  expectSteps(
    scales.map(Math.log),
    notches.map((count) => count * Math.log(zoomSpeed)),
    5,
  )
}

async function nudgeAxes(comfyPage: ComfyPage, scale: number) {
  const gridSpacing = await comfyPage.settings.getSetting<number>(
    'Comfy.SnapToGrid.GridSize',
  )
  const slotSpacing = await comfyPage.page.evaluate(
    () => window.LiteGraph!.NODE_SLOT_HEIGHT,
  )
  const travel = (NUDGE_STEPS * NUDGE_DISTANCE) / scale
  return [
    { name: 'x', index: 0, travel, snapAllowance: gridSpacing },
    { name: 'y', index: 1, travel: travel / 2, snapAllowance: slotSpacing },
  ]
}

async function findEmptyPoint(comfyPage: ComfyPage, start = SELECT_START) {
  const point = await comfyPage.page.evaluate(({ left, top, margin }) => {
    const canvas = window.app!.canvas
    const graph = window.app!.graph
    const rect = canvas.canvas.getBoundingClientRect()
    const isEmpty = (x: number, y: number) =>
      [-margin, 0, margin].every((dx) =>
        [-margin, 0, margin].every((dy) => {
          const [graphX, graphY] = canvas.ds.convertCanvasToOffset([
            x + dx - rect.left,
            y + dy - rect.top,
          ])
          return !graph.getNodeOnPos(graphX, graphY)
        }),
      )
    const startX = rect.left + rect.width * left
    const startY = rect.top + rect.height * top
    for (let y = startY; y < rect.bottom - 200; y += 20) {
      for (let x = startX; x < rect.right - 400; x += 20) {
        if (isEmpty(x, y)) return { x, y }
      }
    }
    return null
  }, start)
  if (!point) throw new Error('No empty canvas point in view')
  return point
}

function countNodesInBox(comfyPage: ComfyPage, from: Position, to: Position) {
  return comfyPage.page.evaluate(
    ({ from, to }) => {
      const app = window.app!
      const [left, top] = app.clientPosToCanvasPos([from.x, from.y])
      const [right, bottom] = app.clientPosToCanvasPos([to.x, to.y])
      return app.graph.nodes.filter((node) => {
        const [x, y, width, height] = node.boundingRect
        return x < right && x + width > left && y < bottom && y + height > top
      }).length
    },
    { from, to },
  )
}

async function findHoverRows(comfyPage: ComfyPage) {
  const visible = await comfyPage.page
    .getByTestId(TestIds.widgets.widget)
    .evaluateAll((rows) =>
      rows.flatMap((row) => {
        const { x, y, width, height } = row.getBoundingClientRect()
        const center = { x: x + width / 2, y: y + height / 2 }
        const topmost = document.elementFromPoint(center.x, center.y)
        return topmost && row.contains(topmost) ? [center] : []
      }),
    )
  expect(visible.length).toBeGreaterThan(1)
  const stride = Math.ceil(visible.length / HOVER_STEPS)
  return Array.from(
    { length: HOVER_STEPS },
    (_, step) => visible[(step * stride) % visible.length],
  )
}

export async function measureZoomFlicks(comfyPage: ComfyPage, name: string) {
  const { mouse } = comfyPage.page
  const center = await canvasCenter(comfyPage)
  await mouse.move(center.x, center.y)
  const start = await readView(comfyPage)
  const scales = [start.scale]
  const notches: number[] = []

  await comfyPage.perf.startMeasuring()
  for (let flick = 0; flick < GESTURES; flick++) {
    const delta = flick % 2 === 0 ? -NOTCH_DELTA : NOTCH_DELTA
    notches.push(-Math.sign(delta) * FLICK_NOTCHES)
    for (let notch = 0; notch < FLICK_NOTCHES; notch++) {
      await mouse.wheel(0, delta)
      await wait(comfyPage, STEP_GAP_MS)
    }
    await wait(comfyPage, PAUSE_MS)
    scales.push((await readView(comfyPage)).scale)
  }
  const measurement = await comfyPage.perf.stopMeasuring(name)

  expectZoomSteps(scales, start.zoomSpeed, notches)
  expect(scales.at(-1)).toBeCloseTo(start.scale, 5)
  return measurement
}

export async function measureZoomSteps(comfyPage: ComfyPage, name: string) {
  const { mouse } = comfyPage.page
  const center = await canvasCenter(comfyPage)
  await mouse.move(center.x, center.y)
  const start = await readView(comfyPage)
  const deltas = [-NOTCH_DELTA, NOTCH_DELTA, NOTCH_DELTA, -NOTCH_DELTA]
  const scales = [start.scale]
  const notches: number[] = []

  await comfyPage.perf.startMeasuring()
  for (let step = 0; step < GESTURES; step++) {
    const delta = deltas[step % deltas.length]
    notches.push(-Math.sign(delta))
    await mouse.wheel(0, delta)
    await wait(comfyPage, PAUSE_MS)
    scales.push((await readView(comfyPage)).scale)
  }
  const measurement = await comfyPage.perf.stopMeasuring(name)

  expectZoomSteps(scales, start.zoomSpeed, notches)
  expect(scales.at(-1)).toBeCloseTo(start.scale, 5)
  return measurement
}

export async function measurePanFlicks(comfyPage: ComfyPage, name: string) {
  const { mouse } = comfyPage.page
  const center = await canvasCenter(comfyPage)
  await mouse.move(center.x, center.y)
  const start = await readView(comfyPage)
  const offsets = [start.x]
  const travel = (PAN_FLICK_STEPS * PAN_FLICK_DISTANCE) / start.scale
  const steps: number[] = []

  await comfyPage.perf.startMeasuring()
  for (let flick = 0; flick < GESTURES; flick++) {
    const direction = flick % 2 === 0 ? 1 : -1
    const from = flick % 2 === 0 ? 0 : PAN_FLICK_STEPS
    steps.push(direction * travel)
    await mouse.down({ button: 'middle' })
    for (let step = 1; step <= PAN_FLICK_STEPS; step++) {
      const traveled = (from + direction * step) * PAN_FLICK_DISTANCE
      await mouse.move(center.x + traveled, center.y + traveled / 2)
      await wait(comfyPage, STEP_GAP_MS / 2)
    }
    await mouse.up({ button: 'middle' })
    await wait(comfyPage, PAUSE_MS)
    offsets.push((await readView(comfyPage)).x)
  }
  const measurement = await comfyPage.perf.stopMeasuring(name)

  expectSteps(offsets, steps, 1)
  expect(offsets.at(-1)).toBeCloseTo(start.x, 1)
  return measurement
}

export async function measureNodeSelect(comfyPage: ComfyPage, name: string) {
  const { mouse } = comfyPage.page
  const grip = await findCenterNodeGrip(comfyPage)
  const empty = await findEmptyPoint(comfyPage)
  const rounds = GESTURES / 2
  const selected: number[] = []

  await comfyPage.perf.startMeasuring()
  for (let round = 0; round < rounds; round++) {
    await mouse.click(grip.x, grip.y)
    await wait(comfyPage, PAUSE_MS)
    selected.push(await selectedCount(comfyPage))
    await mouse.click(empty.x, empty.y)
    await wait(comfyPage, PAUSE_MS)
    selected.push(await selectedCount(comfyPage))
  }
  const measurement = await comfyPage.perf.stopMeasuring(name)

  expect(selected).toEqual(Array.from({ length: rounds }, () => [1, 0]).flat())
  return measurement
}

export async function measureNodeNudges(comfyPage: ComfyPage, name: string) {
  const { mouse } = comfyPage.page
  const grip = await findCenterNodeGrip(comfyPage)
  const position = () => nodeGraphPosition(comfyPage, grip.id)
  const { scale } = await readView(comfyPage)
  const positions = [await position()]
  const directions: number[] = []

  await comfyPage.perf.startMeasuring()
  for (let nudge = 0; nudge < GESTURES; nudge++) {
    const direction = nudge % 2 === 0 ? 1 : -1
    const from = nudge % 2 === 0 ? 0 : NUDGE_STEPS
    directions.push(direction)
    await mouse.move(
      grip.x + from * NUDGE_DISTANCE,
      grip.y + (from * NUDGE_DISTANCE) / 2,
    )
    await mouse.down()
    for (let step = 1; step <= NUDGE_STEPS; step++) {
      const traveled = (from + direction * step) * NUDGE_DISTANCE
      await mouse.move(grip.x + traveled, grip.y + traveled / 2)
      await wait(comfyPage, STEP_GAP_MS / 2)
    }
    await mouse.up()
    await wait(comfyPage, PAUSE_MS)
    positions.push(await position())
  }
  const measurement = await comfyPage.perf.stopMeasuring(name)

  const axes = await nudgeAxes(comfyPage, scale)
  expect(positions).toHaveLength(directions.length + 1)
  directions.forEach((direction, nudge) =>
    axes.forEach((axis) => {
      const moved =
        positions[nudge + 1][axis.index] - positions[nudge][axis.index]
      const traveled = direction * axis.travel
      expect(
        Math.abs(moved - traveled),
        `nudge ${nudge} moved ${moved} on ${axis.name}, pointer travelled ${traveled}`,
      ).toBeLessThan(axis.snapAllowance)
    }),
  )
  return measurement
}

export async function measureBoxSelect(comfyPage: ComfyPage, name: string) {
  const { keyboard, mouse } = comfyPage.page
  const from = await findEmptyPoint(comfyPage, BOX_START)
  const to = await canvasPoint(comfyPage, BOX_END)
  const covered = await countNodesInBox(comfyPage, from, to)
  const rounds = GESTURES / 2
  const selected: number[] = []

  await comfyPage.perf.startMeasuring()
  for (let round = 0; round < rounds; round++) {
    await mouse.move(from.x, from.y)
    await keyboard.down('ControlOrMeta')
    await mouse.down()
    for (let step = 1; step <= BOX_STEPS; step++) {
      await mouse.move(
        from.x + ((to.x - from.x) * step) / BOX_STEPS,
        from.y + ((to.y - from.y) * step) / BOX_STEPS,
      )
      await wait(comfyPage, STEP_GAP_MS)
    }
    await mouse.up()
    await keyboard.up('ControlOrMeta')
    await wait(comfyPage, PAUSE_MS)
    selected.push(await selectedCount(comfyPage))
    await mouse.click(from.x, from.y)
    await wait(comfyPage, PAUSE_MS)
    selected.push(await selectedCount(comfyPage))
  }
  const measurement = await comfyPage.perf.stopMeasuring(name)

  expect(covered).toBeGreaterThan(1)
  expect(selected).toEqual(
    Array.from({ length: rounds }, () => [covered, 0]).flat(),
  )
  return measurement
}

export async function measureHoverSweep(comfyPage: ComfyPage, name: string) {
  const { mouse } = comfyPage.page
  const rows = await findHoverRows(comfyPage)
  const center = await canvasCenter(comfyPage)
  await mouse.move(center.x, center.y)

  await comfyPage.perf.startMeasuring()
  for (const [step, row] of rows.entries()) {
    await mouse.move(row.x, row.y)
    const pauses = (step + 1) % HOVER_STEPS_PER_PAUSE === 0
    await wait(comfyPage, pauses ? PAUSE_MS : STEP_GAP_MS)
  }
  const measurement = await comfyPage.perf.stopMeasuring(name)

  await expect(
    comfyPage.page
      .getByTestId(TestIds.widgets.widget)
      .and(comfyPage.page.locator(':hover')),
  ).toHaveCount(1)
  await expect(comfyPage.page.getByRole('tooltip')).toBeVisible()
  return measurement
}
