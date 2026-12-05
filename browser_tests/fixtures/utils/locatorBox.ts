import type { Locator } from '@playwright/test'

export async function heightOf(locator: Locator): Promise<number> {
  return (await locator.boundingBox())?.height ?? -1
}

export async function boxAspectRatio(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  return box ? box.width / box.height : -1
}

export async function requireBoundingBox(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected the locator to have a bounding box')
  return box
}
