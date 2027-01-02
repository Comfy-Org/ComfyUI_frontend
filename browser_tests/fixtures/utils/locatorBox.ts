import type { Locator } from '@playwright/test'

/** The locator's rendered height, or -1 while it has no box. */
export async function heightOf(locator: Locator): Promise<number> {
  return (await locator.boundingBox())?.height ?? -1
}

/** The locator's rendered width over height, or -1 while it has no box. */
export async function boxAspectRatio(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  return box ? box.width / box.height : -1
}

/** The locator's bounding box; fails the test when it is not rendered. */
export async function requireBoundingBox(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected the locator to have a bounding box')
  return box
}

/** Whether both locators are rendered and their boxes intersect. */
export async function locatorsOverlap(
  first: Locator,
  second: Locator,
): Promise<boolean> {
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()])
  if (!a || !b) return false
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  )
}
