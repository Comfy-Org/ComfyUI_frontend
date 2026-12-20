import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

export function createCanvasEditing(
  canvas: LGraphCanvas,
  updateCursor: () => void,
) {
  let beforeGesture: boolean | undefined
  let duringSuspension: boolean | undefined

  function apply(readOnly: boolean) {
    const changed = canvas.state.readOnly !== readOnly
    canvas.state.readOnly = readOnly
    updateCursor()
    if (changed)
      canvas.dispatchEvent('litegraph:read-only-changed', { readOnly })
  }

  function setMode(readOnly: boolean) {
    if (duringSuspension !== undefined) duringSuspension = readOnly
    else apply(readOnly)
  }

  function request(readOnly: boolean) {
    if (beforeGesture !== undefined) beforeGesture = readOnly
    setMode(readOnly)
  }

  function toggle() {
    const mode =
      duringSuspension === undefined
        ? canvas.read_only
        : (beforeGesture ?? duringSuspension)
    request(!mode)
  }

  function beginGesture() {
    beforeGesture ??= duringSuspension ?? canvas.read_only
    setMode(true)
  }

  function endGesture() {
    if (beforeGesture === undefined) return
    const restore = beforeGesture
    beforeGesture = undefined
    setMode(restore)
  }

  function suspend() {
    duringSuspension = canvas.read_only
    apply(true)
    return () => {
      if (duringSuspension === undefined) return
      const restore = duringSuspension
      duringSuspension = undefined
      apply(restore)
    }
  }

  return { request, toggle, beginGesture, endGesture, suspend }
}
