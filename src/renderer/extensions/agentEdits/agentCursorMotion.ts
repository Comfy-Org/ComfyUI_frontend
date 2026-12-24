import { easeInOutQuad } from '@/lib/litegraph/src/DragAndScale'

interface CursorMotion {
  ease: (progress: number) => number
  glideMs: (distance: number) => number
  maxTripMs: number
}

const SHORT_HOP_MS = 300
const LONG_GLIDE_MS = 650
const LONG_GLIDE_PX = 1000

/** How an agent's cursor travels between nodes; distances are in screen pixels. */
export const CURSOR_MOTIONS = {
  natural: {
    ease: cubicBezier([0.3, 0], [0.1, 1]),
    glideMs: (distance) =>
      SHORT_HOP_MS +
      (LONG_GLIDE_MS - SHORT_HOP_MS) * Math.min(1, distance / LONG_GLIDE_PX),
    maxTripMs: 1600,
  },
  current: { ease: easeInOutQuad, glideMs: () => 450, maxTripMs: 1400 },
  quart: { ease: easeInOutPower(4), glideMs: () => 450, maxTripMs: 1400 },
  quint: { ease: easeInOutPower(5), glideMs: () => 450, maxTripMs: 1400 },
} satisfies Record<string, CursorMotion>

export type CursorMotionName = keyof typeof CURSOR_MOTIONS

function easeInOutPower(power: number) {
  return (progress: number) =>
    progress < 0.5
      ? (2 * progress) ** power / 2
      : 1 - (2 - 2 * progress) ** power / 2
}

function cubicBezier([x1, y1]: [number, number], [x2, y2]: [number, number]) {
  const along = (a: number, b: number, t: number) =>
    3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3
  return (progress: number) => {
    if (progress <= 0 || progress >= 1) return progress
    let low = 0
    let high = 1
    for (let step = 0; step < 20; step++) {
      const middle = (low + high) / 2
      if (along(x1, x2, middle) < progress) low = middle
      else high = middle
    }
    return along(y1, y2, (low + high) / 2)
  }
}
