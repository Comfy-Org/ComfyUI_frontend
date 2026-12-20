import type { Locator } from '@playwright/test'

export interface SettledBox {
  x: number
  y: number
  width: number
  height: number
  drift: number
}

export async function settledBox(
  target: Locator,
  frames: number,
): Promise<SettledBox> {
  return target.evaluate(
    (element, frameCount: number) =>
      new Promise<SettledBox>((resolve) => {
        const first = element.getBoundingClientRect()
        let drift = 0
        let remaining = frameCount
        function sample() {
          const now = element.getBoundingClientRect()
          drift = Math.max(
            drift,
            Math.abs(now.x - first.x),
            Math.abs(now.y - first.y),
          )
          remaining -= 1
          if (remaining > 0) {
            requestAnimationFrame(sample)
            return
          }
          resolve({
            x: now.x,
            y: now.y,
            width: now.width,
            height: now.height,
            drift,
          })
        }
        requestAnimationFrame(sample)
      }),
    frames,
  )
}

export async function isPlaced(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return (
      Number(getComputedStyle(element).opacity) === 1 &&
      box.width > 0 &&
      box.height > 0
    )
  })
}
