export const isCanvasGestureWheel = (event: WheelEvent): boolean =>
  event.ctrlKey ||
  event.metaKey ||
  Math.abs(event.deltaX) > Math.abs(event.deltaY)
