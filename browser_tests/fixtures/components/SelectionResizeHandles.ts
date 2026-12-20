import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'
import type { Position } from '@e2e/fixtures/types'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'

export class SelectionResizeHandles {
  public readonly all: Locator
  public readonly top: Locator
  public readonly topRight: Locator
  public readonly right: Locator
  public readonly bottomRight: Locator

  constructor(page: Page) {
    this.all = page.getByTestId(TestIds.selectionResize.handle)
    this.top = page.getByRole('button', {
      name: 'Resize selection from top',
      exact: true,
    })
    this.topRight = page.getByRole('button', {
      name: 'Resize selection from top-right corner',
      exact: true,
    })
    this.right = page.getByRole('button', {
      name: 'Resize selection from right',
      exact: true,
    })
    this.bottomRight = page.getByRole('button', {
      name: 'Resize selection from bottom-right corner',
      exact: true,
    })
  }

  markOf(handle: Locator): Locator {
    return handle.getByTestId(TestIds.selectionResize.mark)
  }

  async anchorOf(handle: Locator): Promise<Position> {
    return this.centerOf(this.markOf(handle))
  }

  async centerOf(handle: Locator): Promise<Position> {
    const box = await requireBoundingBox(handle)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  async expectCovers(handle: Locator, point: Position, message?: string) {
    const box = await requireBoundingBox(handle)
    expect(
      {
        x: point.x >= box.x && point.x <= box.x + box.width,
        y: point.y >= box.y && point.y <= box.y + box.height,
      },
      message,
    ).toEqual({ x: true, y: true })
  }

  async expectRevealed(handle: Locator, message?: string) {
    await expect(this.markOf(handle), message).toHaveCSS('opacity', '1')
  }

  async expectHidden(handle: Locator, message?: string) {
    await expect(this.markOf(handle), message).toHaveCSS('opacity', '0')
  }
}
