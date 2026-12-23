import { vi } from 'vitest'

class RecordedPath2D implements Pick<
  Path2D,
  'moveTo' | 'lineTo' | 'bezierCurveTo' | 'quadraticCurveTo' | 'arc'
> {
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  quadraticCurveTo(): void {}
  arc(): void {}
}

export const StubPath2D = vi.mockObject(RecordedPath2D, { spy: true })
