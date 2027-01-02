import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { CompassCorners } from '@comfyorg/shared-frontend-utils/geometry'

import { captureGesture } from './canvas/captureGesture'
import type {
  GestureEffect,
  GestureEvent,
  GesturePoint,
  GesturePolicy,
  GestureState,
} from './canvas/reduceGesture'
import { idleGesture, reduceGesture } from './canvas/reduceGesture'

const WHEEL_DELTA_SWITCHING_TRACKPAD_TO_MOUSE = 80
const WHEEL_DELTA_STAYING_IN_MOUSE_MODE = 60

function positionOf(e: PointerEvent): GesturePoint {
  return { x: e.clientX, y: e.clientY }
}

/**
 * Allows click and drag actions to be declared ahead of time during a pointerdown event.
 *
 * By default, it retains the most recent event of each type until it is reset (on pointerup).
 * - {@link eDown}
 * - {@link eMove}
 * - {@link eUp}
 *
 * Depending on whether the user clicks or drags the pointer, only the appropriate callbacks are called:
 * - {@link onClick}
 * - {@link onDoubleClick}
 * - {@link onDragStart}
 * - {@link onDrag}
 * - {@link onDragEnd}
 * - {@link finally}
 */
export class CanvasPointer {
  /** A double click needs its second pointerdown less than this many ms after the first pointerdown. */
  static doubleClickTime = 300

  /** Maximum offset from click location */
  static maxClickDrift = 6

  static trackpadThreshold = 60

  /**
   * The minimum time between "wheel" events to allow switching between trackpad
   * and mouse modes.
   */
  static trackpadMaxGap = 500

  /** The maximum time in milliseconds to buffer a high-res wheel event. */
  static maxHighResBufferTime = 10

  /** The element this PointerState should capture input against when dragging. */
  element: Element
  pointerId?: number

  get dragStarted(): boolean {
    return this.state.phase === 'dragging'
  }

  private state: GestureState = idleGesture
  private releaseCapture?: () => void

  static gesturePolicy(): GesturePolicy {
    return {
      maxClickDrift: CanvasPointer.maxClickDrift,
      doubleClickTime: CanvasPointer.doubleClickTime,
    }
  }

  isDouble: boolean = false
  isDown: boolean = false

  resizeDirection?: CompassCorners

  clearEventsOnReset: boolean = true

  eDown?: CanvasPointerEvent
  eMove?: CanvasPointerEvent
  eUp?: CanvasPointerEvent

  /** Screen-space travel already applied by canvas panning since the last pointerdown */
  panTravel: [number, number] = [0, 0]

  detectedDevice: 'mouse' | 'trackpad' = 'mouse'

  lastWheelEventTime: number = 0

  hasReceivedWheelEvent: boolean = false

  bufferedLinuxEvent?: WheelEvent

  bufferedLinuxEventTime: number = 0

  linuxBufferTimeoutId?: ReturnType<typeof setTimeout>

  /**
   * If set, as soon as the mouse moves outside the click drift threshold, this action is run once.
   *
   * It is possible for no `pointermove` events to occur, but still be far from
   * the original `pointerdown` event. In this case, {@link eMove} will be null, and
   * {@link onDragEnd} will be called immediately after {@link onDragStart}.
   * @param pointer [DEPRECATED]
   */
  onDragStart?(pointer: this, eMove?: CanvasPointerEvent): unknown

  onDrag?(eMove: CanvasPointerEvent): unknown

  /**
   * Called on pointerup after dragging (i.e. not called if clicked).
   * @param upEvent The pointerup or pointermove event that triggered this callback
   */
  onDragEnd?(upEvent: CanvasPointerEvent): unknown

  onDragCancel?(): unknown

  /**
   * Callback that will be run once, the next time a pointerup event appears to be a normal click.
   * @param upEvent The pointerup or pointermove event that triggered this callback
   */
  onClick?(upEvent: CanvasPointerEvent): unknown

  onDoubleClick?(upEvent: CanvasPointerEvent): unknown

  /**
   * Run-once callback, called at the end of any click or drag, whether or not it was successful in any way.
   *
   * The setter of this callback will call the existing value before replacing it.
   * Therefore, simply setting this value twice will execute the first callback.
   */
  get finally() {
    return this._finally
  }

  set finally(value) {
    try {
      this._finally?.()
    } finally {
      this._finally = value
    }
  }

  private _finally?: () => unknown

  constructor(element: Element) {
    this.element = element
  }

  down(e: CanvasPointerEvent): void {
    this.reset()
    this.eDown = e
    this.pointerId = e.pointerId
    this.releaseCapture = captureGesture(this.element, e.pointerId, () =>
      this.reset(),
    )
    this.dispatch(
      {
        type: 'down',
        position: positionOf(e),
        timeStamp: e.timeStamp,
        button: e.button,
        policy: CanvasPointer.gesturePolicy(),
      },
      e,
    )
  }

  move(e: CanvasPointerEvent): void {
    const { eDown } = this
    if (!eDown) return

    if (!(e.buttons & eDown.buttons)) {
      if (this.state.phase !== 'idle') {
        this.eUp = e
        this.dispatch(this.upEvent(e), e)
      }
      this.reset()
      return
    }
    this.eMove = e
    this.dispatch({ type: 'move', position: positionOf(e) }, e)
  }

  /** @returns `true` if the gesture ended as a click rather than a drag */
  up(e: CanvasPointerEvent): boolean {
    if (e.button !== this.eDown?.button) return false

    this.eUp = e
    const effects = this.dispatch(this.upEvent(e), e)
    this.reset()
    return !effects.includes('endDrag')
  }

  private upEvent(e: CanvasPointerEvent): GestureEvent {
    return {
      type: 'up',
      position: positionOf(e),
      acceptsDoubleClick: !!this.onDoubleClick,
    }
  }

  private dispatch(
    event: GestureEvent,
    e: CanvasPointerEvent,
  ): GestureEffect[] {
    const { state, effects } = reduceGesture(this.state, event)
    this.state = state
    const eMove = event.type === 'move' ? e : undefined
    const handlers: Record<GestureEffect, () => void> = {
      click: () => this.onClick?.(e),
      doubleClick: () => this.onDoubleClick?.(e),
      startDrag: () => {
        this.onDragStart?.(this, eMove)
        delete this.onDragStart
      },
      movePress: () => this.onDrag?.(e),
      moveDrag: () => this.onDrag?.(e),
      endDrag: () => this.onDragEnd?.(e),
      cancelDrag: () => this.onDragCancel?.(),
    }
    for (const effect of effects) handlers[effect]()
    return effects
  }

  isTrackpadGesture(e: WheelEvent): boolean {
    const now = performance.now()
    const timeSinceLastEvent = Math.max(0, now - this.lastWheelEventTime)
    this.lastWheelEventTime = now

    if (this._isHighResWheelEvent(e, now)) {
      this.detectedDevice = 'mouse'
    } else if (this._isWithinCooldown(timeSinceLastEvent)) {
      if (this._shouldBufferLinuxEvent(e)) {
        this._bufferLinuxEvent(e, now)
      }
    } else {
      this._updateDeviceMode(e, now)
      this.hasReceivedWheelEvent = true
    }

    return this.detectedDevice === 'trackpad'
  }

  private _isHighResWheelEvent(event: WheelEvent, now: number): boolean {
    if (!this.bufferedLinuxEvent || this.bufferedLinuxEventTime <= 0) {
      return false
    }

    const timeSinceBuffer = now - this.bufferedLinuxEventTime

    if (timeSinceBuffer > CanvasPointer.maxHighResBufferTime) {
      this._clearLinuxBuffer()
      return false
    }

    if (
      event.deltaX === 0 &&
      this._isLinuxWheelPattern(this.bufferedLinuxEvent.deltaY, event.deltaY)
    ) {
      this._clearLinuxBuffer()
      return true
    }

    return false
  }

  private _isWithinCooldown(timeSinceLastEvent: number): boolean {
    const isFirstEvent = !this.hasReceivedWheelEvent
    const cooldownExpired = timeSinceLastEvent >= CanvasPointer.trackpadMaxGap
    return !isFirstEvent && !cooldownExpired
  }

  private _updateDeviceMode(event: WheelEvent, now: number): void {
    if (this._isTrackpadPattern(event)) {
      this.detectedDevice = 'trackpad'
    } else if (this._isMousePattern(event)) {
      this.detectedDevice = 'mouse'
    } else if (
      this.detectedDevice === 'trackpad' &&
      this._shouldBufferLinuxEvent(event)
    ) {
      this._bufferLinuxEvent(event, now)
    }
  }

  private _clearLinuxBuffer(): void {
    this.bufferedLinuxEvent = undefined
    this.bufferedLinuxEventTime = 0
    if (this.linuxBufferTimeoutId !== undefined) {
      clearTimeout(this.linuxBufferTimeoutId)
      this.linuxBufferTimeoutId = undefined
    }
  }

  private _isTrackpadPattern(event: WheelEvent): boolean {
    const isTwoFingerPan = event.deltaX !== 0 && event.deltaY !== 0
    const isPinchToZoom = event.ctrlKey && Math.abs(event.deltaY) < 10
    return isTwoFingerPan || isPinchToZoom
  }

  private _isMousePattern(event: WheelEvent): boolean {
    const absoluteDeltaY = Math.abs(event.deltaY)

    if (absoluteDeltaY > WHEEL_DELTA_SWITCHING_TRACKPAD_TO_MOUSE) return true

    return (
      absoluteDeltaY >= WHEEL_DELTA_STAYING_IN_MOUSE_MODE &&
      event.deltaX === 0 &&
      this.detectedDevice === 'mouse'
    )
  }

  private _shouldBufferLinuxEvent(event: WheelEvent): boolean {
    const absoluteDeltaY = Math.abs(event.deltaY)
    const isInLinuxRange = absoluteDeltaY >= 10 && absoluteDeltaY < 60
    const isVerticalOnly = event.deltaX === 0
    const hasIntegerDelta = Number.isInteger(event.deltaY)

    return (
      this.detectedDevice === 'trackpad' &&
      isInLinuxRange &&
      isVerticalOnly &&
      hasIntegerDelta
    )
  }

  private _bufferLinuxEvent(event: WheelEvent, now: number): void {
    if (this.linuxBufferTimeoutId !== undefined) {
      clearTimeout(this.linuxBufferTimeoutId)
    }

    this.bufferedLinuxEvent = event
    this.bufferedLinuxEventTime = now

    this.linuxBufferTimeoutId = setTimeout(() => {
      this._clearLinuxBuffer()
    }, CanvasPointer.maxHighResBufferTime)
  }

  private _isLinuxWheelPattern(deltaY1: number, deltaY2: number): boolean {
    const absolute1 = Math.abs(deltaY1)
    const absolute2 = Math.abs(deltaY2)

    if (absolute1 === 0 || absolute2 === 0) return false
    if (absolute1 === absolute2) return true

    return absolute1 % absolute2 === 0 || absolute2 % absolute1 === 0
  }

  /**
   * Resets the state of this {@link CanvasPointer} instance.
   *
   * Releases pointer capture, cancels any active drag, runs final cleanup,
   * then clears callbacks and intra-click state.
   */
  reset(): void {
    const { releaseCapture } = this
    this.releaseCapture = undefined
    this.pointerId = undefined
    releaseCapture?.()
    try {
      if (this.eDown) this.dispatch({ type: 'cancel' }, this.eDown)
    } finally {
      try {
        this.finally = undefined
      } finally {
        delete this.onClick
        delete this.onDoubleClick
        delete this.onDragStart
        delete this.onDrag
        delete this.onDragEnd
        delete this.onDragCancel

        this.isDown = false
        this.isDouble = false
        this.resizeDirection = undefined
        this.panTravel = [0, 0]

        if (this.clearEventsOnReset) {
          this.eDown = undefined
          this.eMove = undefined
          this.eUp = undefined
        }
      }
    }
  }
}

type RegisteredCanvasPointer = CanvasPointer

declare module '@comfyorg/graph-model/entityRegistry' {
  interface CanvasPointer extends RegisteredCanvasPointer {}
}
