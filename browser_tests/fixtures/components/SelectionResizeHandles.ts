import type { Locator, Page } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'
import type { Position } from '@e2e/fixtures/types'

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
      exact: true
    })
    this.topRight = page.getByRole('button', {
      name: 'Resize selection from top-right corner',
      exact: true
    })
    this.right = page.getByRole('button', {
      name: 'Resize selection from right',
      exact: true
    })
    this.bottomRight = page.getByRole('button', {
      name: 'Resize selection from bottom-right corner',
      exact: true
    })
  }

  markOf(handle: Locator): Locator {
    return handle.getByTestId(TestIds.selectionResize.mark)
  }

  async anchorOf(handle: Locator): Promise<Position> {
    return this.centerOf(this.markOf(handle))
  }

  async centerOf(handle: Locator): Promise<Position> {
    const box = await handle.boundingBox()
    if (!box) throw new Error('resize handle should have layout')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
}
