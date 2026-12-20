import { reactive } from 'vue'

interface Canvas {
  read_only: boolean
}

interface Hold {
  initial: boolean
  requested?: boolean
  count: number
}

const holds = reactive(new WeakMap<Canvas, Hold>())

export function pendingCanvasReadOnly(canvas: Canvas): boolean | undefined {
  return holds.get(canvas)?.requested
}

export function toggleCanvasReadOnly(canvas: Canvas): void {
  canvas.read_only = !(pendingCanvasReadOnly(canvas) ?? canvas.read_only)
}

export function deferCanvasReadOnly(
  canvas: Canvas,
  { requested }: { requested: boolean },
): boolean {
  const hold = holds.get(canvas)
  if (!hold || !canvas.read_only) return false
  hold.requested = requested
  return true
}

export function holdCanvasReadOnly(canvas: Canvas): () => void {
  const hold: Hold = holds.get(canvas) ?? {
    initial: canvas.read_only,
    count: 0,
  }
  hold.count++
  if (hold.count === 1) {
    holds.set(canvas, hold)
    if (!canvas.read_only) canvas.read_only = true
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--hold.count) return
    holds.delete(canvas)
    canvas.read_only = hold.requested ?? hold.initial
  }
}
