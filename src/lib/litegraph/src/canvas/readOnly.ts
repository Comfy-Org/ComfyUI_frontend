interface Canvas {
  read_only: boolean
}

interface Hold {
  canInterrupt?: () => boolean
}

const holds = new WeakMap<Canvas, { requested: boolean; active: Set<Hold> }>()

export function toggleCanvasReadOnly(canvas: Canvas): void {
  const hold = holds.get(canvas)
  if (!hold || [...hold.active].every((entry) => entry.canInterrupt?.())) {
    canvas.read_only = !canvas.read_only
    return
  }
  canvas.read_only = !hold.requested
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

export function holdCanvasReadOnly(
  canvas: Canvas,
  { canInterrupt }: Hold = {},
): () => void {
  const hold = holds.get(canvas) ?? {
    requested: canvas.read_only,
    active: new Set<Hold>(),
  }
  const entry = { canInterrupt }
  hold.active.add(entry)
  if (hold.active.size === 1) {
    holds.set(canvas, hold)
    if (!canvas.read_only) canvas.read_only = true
  }
  return () => {
    if (!hold.active.delete(entry) || hold.active.size) return
    holds.delete(canvas)
    canvas.read_only = hold.requested
  }
}
