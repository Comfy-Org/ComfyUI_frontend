import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'
import type { Locator, Mouse } from '@playwright/test'

import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import type { Position } from '@e2e/fixtures/types'

interface DragOptions {
  button?: 'left' | 'right' | 'middle'
  clickCount?: number
  steps?: number
}

export class ComfyMouse implements Omit<Mouse, 'move'> {
  static defaultSteps = 5
  static defaultOptions: DragOptions = { steps: ComfyMouse.defaultSteps }

  readonly mouse: Mouse

  constructor(readonly comfyPage: ComfyPageCore) {
    this.mouse = comfyPage.page.mouse
  }

  async nextFrame() {
    await this.comfyPage.nextFrame()
  }

  async drag(to: Position, options = ComfyMouse.defaultOptions) {
    const { steps, ...downOptions } = options

    await this.mouse.down(downOptions)
    await this.nextFrame()

    await this.move(to, { steps })
    await this.nextFrame()
  }

  async drop(options = ComfyMouse.defaultOptions) {
    await this.mouse.up(options)
    await this.nextFrame()
  }

  async dragAndDrop(
    from: Position,
    to: Position,
    options = ComfyMouse.defaultOptions,
  ) {
    const { steps } = options

    await this.nextFrame()

    await this.move(from, { steps })
    await this.drag(to, options)
    await this.drop(options)
  }

  async middleDrag(
    from: Position,
    to: Position,
    options: Omit<DragOptions, 'button'> = {},
  ) {
    await this.dragAndDrop(from, to, { ...options, button: 'middle' })
  }

  async middleDragFromCenter(
    locator: Locator,
    delta: Point2D,
    options: Omit<DragOptions, 'button'> = {},
  ) {
    await locator.waitFor({ state: 'visible' })
    const box = await locator.boundingBox()
    if (!box) throw new Error('middleDragFromCenter: bounding box not found')

    const start = {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    }
    await this.middleDrag(
      start,
      { x: start.x + delta.x, y: start.y + delta.y },
      options,
    )
  }

  async move(to: Position, options = ComfyMouse.defaultOptions) {
    await this.mouse.move(to.x, to.y, options)
    await this.nextFrame()
  }

  async dragElementBy(element: Locator, { x, y }: { x?: number; y?: number }) {
    const elementBox = await element.boundingBox()
    if (!elementBox) throw new Error('element should have layout')

    const cx = elementBox.x + elementBox.width / 2
    const cy = elementBox.y + elementBox.height / 2

    await this.dragAndDrop(
      { x: cx, y: cy },
      { x: cx + (x ?? 0), y: cy + (y ?? 0) },
    )
  }

  async clickCenter(target: Locator, options?: Parameters<Mouse['click']>[2]) {
    const box = await target.boundingBox()
    if (!box) throw new Error('element should have layout')
    await this.mouse.click(
      box.x + box.width / 2,
      box.y + box.height / 2,
      options,
    )
  }

  async hold(...args: Parameters<Mouse['down']>) {
    await this.mouse.down(...args)
    const release = new AsyncDisposableStack()
    release.defer(() => this.mouse.up(...args))
    return release
  }

  async click(...args: Parameters<Mouse['click']>) {
    return await this.mouse.click(...args)
  }

  async dblclick(...args: Parameters<Mouse['dblclick']>) {
    return await this.mouse.dblclick(...args)
  }

  async down(...args: Parameters<Mouse['down']>) {
    return await this.mouse.down(...args)
  }

  async up(...args: Parameters<Mouse['up']>) {
    return await this.mouse.up(...args)
  }

  async wheel(...args: Parameters<Mouse['wheel']>) {
    return await this.mouse.wheel(...args)
  }
}
