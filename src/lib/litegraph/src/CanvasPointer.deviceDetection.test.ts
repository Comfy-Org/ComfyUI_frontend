import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'

const HappyDomWheelEvent = WheelEvent

function remainderWithoutNegativeZero(value: number, base: number) {
  return Math.abs(value) % base
}

class WheelEventWithModifiers extends HappyDomWheelEvent {
  override readonly ctrlKey: boolean

  constructor(type: string, eventInitDict: WheelEventInit = {}) {
    super(type, eventInitDict)
    this.ctrlKey = eventInitDict.ctrlKey ?? false
  }
}

describe('CanvasPointer Device Detection - Efficient Timestamp-Based TDD Tests', () => {
  let element: HTMLDivElement
  let pointer: CanvasPointer

  beforeEach(() => {
    vi.stubGlobal('WheelEvent', WheelEventWithModifiers)
    element = document.createElement('div')
    pointer = new CanvasPointer(element)
    vi.spyOn(performance, 'now').mockReturnValue(0)
    vi.spyOn(global, 'setTimeout')
    vi.spyOn(global, 'clearTimeout')
  })

  describe('Initial State', () => {
    it('should start in mouse detected mode immediately after loading', () => {
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should have no last wheel event time immediately after loading', () => {
      expect(pointer.lastWheelEventTime).toBe(0)
      expect(pointer.hasReceivedWheelEvent).toBe(false)
    })

    it('should have no buffered Linux event immediately after loading', () => {
      expect(pointer.bufferedLinuxEvent).toBeUndefined()
      expect(pointer.bufferedLinuxEventTime).toBe(0)
      expect(pointer.linuxBufferTimeoutId).toBeUndefined()
    })
  })

  describe('First Event Detection', () => {
    describe('switching to trackpad on first event', () => {
      it('should switch to trackpad if first event is pinch-to-zoom with deltaY < 10', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: 9.5,
          deltaX: 0,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('trackpad')
        expect(
          pointer.lastWheelEventTime,
          'records performance.now() at the event',
        ).toBe(0)
      })

      it('should switch to trackpad if first event is pinch-to-zoom with deltaY = 9.999', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: 9.999,
          deltaX: 0,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('trackpad')
      })

      it('should NOT switch to trackpad if first event is pinch-to-zoom with deltaY = 10', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: 10,
          deltaX: 0,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('mouse')
      })

      it('should switch to trackpad if first event is two-finger panning with integer values', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: false,
          deltaY: 5,
          deltaX: -3,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('trackpad')
      })

      it('should switch to trackpad if first event is two-finger panning with ctrlKey true', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: 7,
          deltaX: 4,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('trackpad')
      })

      it('should switch to trackpad if first event is negative pinch-to-zoom with deltaY > -10', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: -9.5,
          deltaX: 0,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('trackpad')
      })
    })

    describe('remaining in mouse mode on first event', () => {
      it('should remain in mouse mode if first event is pinch-to-zoom with deltaY >= 10', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: 10.1,
          deltaX: 0,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('mouse')
      })

      it('should remain in mouse mode if first event is mouse wheel with deltaY = 120', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: false,
          deltaY: 120,
          deltaX: 0,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('mouse')
      })

      it('should remain in mouse mode if first event has only deltaY (no deltaX)', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: false,
          deltaY: 30,
          deltaX: 0,
        })

        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('mouse')
      })
    })
  })

  describe('Mode Switching from Mouse to Trackpad', () => {
    beforeEach(() => {
      pointer.detectedDevice = 'mouse'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
    })

    it('should switch to trackpad on two-finger panning with non-zero deltaX and deltaY', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 15,
        deltaX: 8,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should NOT switch to trackpad on two-finger panning with zero deltaX', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 15,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should NOT switch to trackpad on two-finger panning with zero deltaY', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 0,
        deltaX: 15,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should switch to trackpad on pinch-to-zoom with deltaY < 10', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 9.99,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should switch to trackpad on pinch-to-zoom with deltaY = -5.5', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: -5.5,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should NOT switch to trackpad on pinch-to-zoom with deltaY = 10', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 10,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should NOT switch to trackpad on pinch-to-zoom with deltaY = -10', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: -10,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })
  })

  describe('Mode Switching from Trackpad to Mouse', () => {
    beforeEach(() => {
      pointer.detectedDevice = 'trackpad'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
    })

    it('should switch to mouse on clear mouse wheel event with deltaY > 80', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 80.1,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should switch to mouse on clear mouse wheel event with deltaY = 120', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 120,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should switch to mouse on clear mouse wheel event with negative deltaY < -80', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: -90,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should NOT switch to mouse with deltaY = 80', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 80,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should NOT switch to mouse with deltaY = -80', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: -80,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should NOT switch to mouse with deltaY = 79.999', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 79.999,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('trackpad')
    })
  })

  describe('500ms Cooldown Period', () => {
    it('should NOT allow switching from mouse to trackpad within 500ms', () => {
      pointer.detectedDevice = 'mouse'

      vi.spyOn(performance, 'now').mockReturnValue(0)
      const event1 = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 60,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)
      expect(pointer.lastWheelEventTime).toBe(0)

      vi.spyOn(performance, 'now').mockReturnValue(499)
      const event2 = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 5,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should allow switching from mouse to trackpad after 500ms', () => {
      pointer.detectedDevice = 'mouse'

      vi.spyOn(performance, 'now').mockReturnValue(0)
      const event1 = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 60,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(500)
      const event2 = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 5,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should NOT allow switching from trackpad to mouse within 500ms', () => {
      pointer.detectedDevice = 'trackpad'

      vi.spyOn(performance, 'now').mockReturnValue(0)
      const event1 = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 5,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(400)
      const event2 = new WheelEvent('wheel', {
        ctrlKey: false,
        deltaY: 120,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should maintain cooldown even with multiple events', () => {
      pointer.detectedDevice = 'mouse'

      const trackpadEvents = [
        { deltaY: 5, deltaX: 3 },
        { deltaY: -7, deltaX: 2 },
        { deltaY: 8, deltaX: -4 },
      ]

      vi.spyOn(performance, 'now').mockReturnValue(0)
      pointer.isTrackpadGesture(
        new WheelEvent('wheel', { deltaY: 60, deltaX: 0 }),
      )

      trackpadEvents.forEach((eventData, index) => {
        vi.spyOn(performance, 'now').mockReturnValue((index + 1) * 100)
        const event = new WheelEvent('wheel', eventData)
        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('mouse')
      })

      const lastTrackpadEventMs = trackpadEvents.length * 100
      vi.spyOn(performance, 'now').mockReturnValue(lastTrackpadEventMs + 500)
      const switchEvent = new WheelEvent('wheel', { deltaY: 5, deltaX: 3 })
      pointer.isTrackpadGesture(switchEvent)
      expect(pointer.detectedDevice).toBe('trackpad')
    })
  })

  describe('Linux Wheel Event Buffering', () => {
    beforeEach(() => {
      pointer.detectedDevice = 'trackpad'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
    })

    it('should buffer possible Linux wheel event and create single timeout', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.bufferedLinuxEvent).toBe(event)
      expect(pointer.bufferedLinuxEventTime).toBe(500)
      expect(
        pointer.detectedDevice,
        'a buffered Linux event does not switch the device before its follow-up',
      ).toBe('trackpad')

      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)
      expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 10)
    })

    it('should reuse timer when buffering new Linux event', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout')

      vi.spyOn(performance, 'now').mockReturnValue(500)
      const event1 = new WheelEvent('wheel', { deltaY: 15, deltaX: 0 })
      pointer.isTrackpadGesture(event1)
      const firstTimeoutId = pointer.linuxBufferTimeoutId

      vi.spyOn(performance, 'now').mockReturnValue(505)
      const event2 = new WheelEvent('wheel', { deltaY: 10, deltaX: 0 })
      pointer.isTrackpadGesture(event2)

      expect(clearTimeoutSpy).toHaveBeenCalledWith(firstTimeoutId)
      expect(setTimeoutSpy).toHaveBeenCalledTimes(2)
      expect(pointer.bufferedLinuxEvent).toBe(event2)
    })

    it('should buffer negative Linux wheel values', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        deltaY: -10,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.bufferedLinuxEvent).toBe(event)
      expect(pointer.detectedDevice).toBe('trackpad')
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)
    })

    it('should NOT buffer event with deltaY < 10', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        deltaY: 9,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.bufferedLinuxEvent).toBeUndefined()
      expect(pointer.detectedDevice).toBe('trackpad')
      expect(setTimeoutSpy).not.toHaveBeenCalled()
    })

    it('should NOT buffer event with non-zero deltaX', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 1,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.bufferedLinuxEvent).toBeUndefined()
      expect(pointer.detectedDevice).toBe('trackpad')
      expect(setTimeoutSpy).not.toHaveBeenCalled()
    })

    it('should switch to mouse if follow-up event has same deltaY within 10ms', () => {
      const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout')

      vi.spyOn(performance, 'now').mockReturnValue(500)
      const event1 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)
      expect(pointer.bufferedLinuxEvent).toBe(event1)
      const timeoutId = pointer.linuxBufferTimeoutId

      vi.spyOn(performance, 'now').mockReturnValue(509)
      const event2 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('mouse')
      expect(pointer.bufferedLinuxEvent).toBeUndefined()
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timeoutId)
    })

    it('should switch to mouse if follow-up event is divisible by original deltaY within 10ms', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(505)
      const event2 = new WheelEvent('wheel', {
        deltaY: 30,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('mouse')
      expect(pointer.bufferedLinuxEvent).toBeUndefined()
    })

    it('should switch to mouse if follow-up deltaY is divisible by original (base 15)', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 15,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(508)
      const event2 = new WheelEvent('wheel', {
        deltaY: 45,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should switch to mouse if original deltaY is divisible by follow-up', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 30,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(507)
      const event2 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should NOT switch to mouse if follow-up is not divisible', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(505)
      const event2 = new WheelEvent('wheel', {
        deltaY: 13,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should NOT switch to mouse if follow-up comes after 10ms', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(511)
      const event2 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should call clearLinuxBuffer method after 10ms timeout', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event)
      expect(pointer.bufferedLinuxEvent).toBe(event)

      vi.runOnlyPendingTimers()
      expect(pointer.bufferedLinuxEvent).toBeUndefined()
      expect(pointer.linuxBufferTimeoutId).toBeUndefined()
    })

    it('should handle negative Linux wheel values', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: -15,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(505)
      const event2 = new WheelEvent('wheel', {
        deltaY: -15,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should handle mixed sign Linux wheel values if divisible', () => {
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(505)
      const event2 = new WheelEvent('wheel', {
        deltaY: -30,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)

      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should allow buffering during 500ms cooldown as exception', () => {
      pointer.detectedDevice = 'trackpad'

      vi.spyOn(performance, 'now').mockReturnValue(0)
      const event1 = new WheelEvent('wheel', {
        deltaY: 5,
        deltaX: 2,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(100)
      const event2 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.bufferedLinuxEvent).toBe(event2)

      vi.spyOn(performance, 'now').mockReturnValue(105)
      const event3 = new WheelEvent('wheel', {
        deltaY: 20,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event3)

      expect(pointer.detectedDevice).toBe('mouse')
    })
  })

  describe('Performance and Efficiency', () => {
    it('should not create timers for regular wheel events', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      pointer.detectedDevice = 'mouse'
      const frameIntervalAt60FpsMs = 16

      for (let i = 0; i < 100; i++) {
        vi.spyOn(performance, 'now').mockReturnValue(i * frameIntervalAt60FpsMs)
        const event = new WheelEvent('wheel', {
          deltaY: 120,
          deltaX: 0,
        })
        pointer.isTrackpadGesture(event)
      }

      expect(setTimeoutSpy).not.toHaveBeenCalled()
    })

    it('should create at most one timer for Linux detection', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      pointer.detectedDevice = 'trackpad'

      vi.spyOn(performance, 'now').mockReturnValue(500)
      const event1 = new WheelEvent('wheel', { deltaY: 10, deltaX: 0 })
      pointer.isTrackpadGesture(event1)

      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)

      for (let i = 1; i <= 10; i++) {
        vi.spyOn(performance, 'now').mockReturnValue(500 + i * 100)
        const event = new WheelEvent('wheel', { deltaY: 5, deltaX: 3 })
        pointer.isTrackpadGesture(event)
      }

      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)
    })

    it('should handle thousands of events efficiently', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')
      let maxTimersCreated = 0

      for (let i = 0; i < 10000; i++) {
        vi.spyOn(performance, 'now').mockReturnValue(i)

        const simulatedInput = (
          ['mouseWheel', 'trackpadTwoFingerScroll', 'pinchToZoom'] as const
        )[i % 3]
        let event: WheelEvent

        if (simulatedInput === 'mouseWheel') {
          event = new WheelEvent('wheel', {
            deltaY: 120,
            deltaX: 0,
          })
        } else if (simulatedInput === 'trackpadTwoFingerScroll') {
          event = new WheelEvent('wheel', {
            deltaY: Math.floor(Math.random() * 20),
            deltaX: Math.floor(Math.random() * 20),
          })
        } else {
          event = new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY: Math.random() * 10,
            deltaX: 0,
          })
        }

        pointer.isTrackpadGesture(event)

        maxTimersCreated = Math.max(
          maxTimersCreated,
          setTimeoutSpy.mock.calls.length,
        )
      }

      expect(maxTimersCreated).toBeLessThan(10)
    })

    it('should use minimal memory with timestamp approach', () => {
      const initialProps = Object.keys(pointer).length

      for (let i = 0; i < 1000; i++) {
        vi.spyOn(performance, 'now').mockReturnValue(i * 10)
        const event = new WheelEvent('wheel', {
          deltaY: 60 + Math.random() * 100,
          deltaX: Math.random() * 50,
        })
        pointer.isTrackpadGesture(event)
      }

      const finalProps = Object.keys(pointer).length
      expect(
        finalProps - initialProps,
        'wheel tracking adds only a few timestamp fields',
      ).toBeLessThanOrEqual(5)

      expect(typeof pointer.lastWheelEventTime).toBe('number')
      expect(typeof pointer.bufferedLinuxEventTime).toBe('number')
    })

    it('should handle rapid mode switching efficiently', () => {
      const setTimeoutSpy = vi.spyOn(global, 'setTimeout')

      const cycleLongerThanCooldownMs = 600
      for (let i = 0; i < 100; i++) {
        const baseTime = i * cycleLongerThanCooldownMs

        vi.spyOn(performance, 'now').mockReturnValue(baseTime)
        pointer.isTrackpadGesture(
          new WheelEvent('wheel', { deltaY: 120, deltaX: 0 }),
        )

        vi.spyOn(performance, 'now').mockReturnValue(baseTime + 500)
        pointer.isTrackpadGesture(
          new WheelEvent('wheel', { deltaY: 5, deltaX: 3 }),
        )
      }

      expect(setTimeoutSpy.mock.calls.length).toBeLessThan(5)
    })
  })

  describe('Edge Cases and Complex Scenarios', () => {
    it('should handle float values correctly for mouse detection', () => {
      pointer.detectedDevice = 'trackpad'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 60.5,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)
      expect(pointer.detectedDevice).toBe('trackpad')

      vi.spyOn(performance, 'now').mockReturnValue(1000)
      const event2 = new WheelEvent('wheel', {
        deltaY: 80.1,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should handle integer values correctly for trackpad detection', () => {
      pointer.detectedDevice = 'mouse'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event = new WheelEvent('wheel', {
        deltaY: 5,
        deltaX: 3,
      })
      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should stay in mouse mode on a first pinch-to-zoom with deltaY above 10', () => {
      const event = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 250.5,
        deltaX: 0,
      })

      pointer.isTrackpadGesture(event)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should handle rapid event sequences', () => {
      pointer.detectedDevice = 'mouse'
      pointer.lastWheelEventTime = 0

      for (let i = 0; i < 10; i++) {
        vi.spyOn(performance, 'now').mockReturnValue(i * 30)
        const event = new WheelEvent('wheel', {
          deltaY: 60,
          deltaX: 0,
        })
        pointer.isTrackpadGesture(event)
        expect(pointer.detectedDevice).toBe('mouse')
      }
    })

    it('should handle boundary values for pinch-to-zoom detection', () => {
      const event1 = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)
      expect(pointer.detectedDevice).toBe('mouse')

      pointer = new CanvasPointer(element)
      const event2 = new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: 9.999999,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.detectedDevice).toBe('trackpad')
    })

    it('should handle boundary values for mouse wheel detection', () => {
      pointer.detectedDevice = 'trackpad'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 80,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)
      expect(pointer.detectedDevice).toBe('trackpad')

      vi.spyOn(performance, 'now').mockReturnValue(1000)
      const event2 = new WheelEvent('wheel', {
        deltaY: 80.000001,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should handle Linux wheel detection with various multiples', () => {
      pointer.detectedDevice = 'trackpad'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event1)

      vi.spyOn(performance, 'now').mockReturnValue(505)
      const event2 = new WheelEvent('wheel', {
        deltaY: 50,
        deltaX: 0,
      })
      pointer.isTrackpadGesture(event2)
      expect(pointer.detectedDevice).toBe('mouse')
    })

    it('should not confuse trackpad integers with Linux wheel', () => {
      pointer.detectedDevice = 'trackpad'
      pointer.lastWheelEventTime = 0
      pointer.hasReceivedWheelEvent = true
      vi.spyOn(performance, 'now').mockReturnValue(500)

      const event1 = new WheelEvent('wheel', {
        deltaY: 10,
        deltaX: 5,
      })
      pointer.isTrackpadGesture(event1)

      expect(pointer.bufferedLinuxEvent).toBeUndefined()
      expect(pointer.detectedDevice).toBe('trackpad')
    })
  })

  describe('Input Type Validation', () => {
    describe('Two-finger panning validation', () => {
      it('should accept integer deltaY values', () => {
        const values = [0, 1, -1, 100, -100, 999, -999]
        values.forEach((deltaY) => {
          const event = new WheelEvent('wheel', {
            ctrlKey: false,
            deltaY,
            deltaX: 5,
          })
          expect(Number.isInteger(event.deltaY)).toBe(true)
        })
      })

      it('should accept integer deltaX values', () => {
        const values = [0, 1, -1, 100, -100, 999, -999]
        values.forEach((deltaX) => {
          const event = new WheelEvent('wheel', {
            ctrlKey: false,
            deltaY: 5,
            deltaX,
          })
          expect(Number.isInteger(event.deltaX)).toBe(true)
        })
      })

      it('should handle ctrlKey true or false', () => {
        ;[true, false].forEach((ctrlKey) => {
          const event = new WheelEvent('wheel', {
            ctrlKey,
            deltaY: 5,
            deltaX: 3,
          })
          expect(typeof event.ctrlKey).toBe('boolean')
        })
      })
    })

    describe('Pinch-to-zoom validation', () => {
      it('should always have ctrlKey true', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: 5.5,
          deltaX: 0,
        })
        expect(event.ctrlKey).toBe(true)
      })

      it('should accept float deltaY values in range -1000 to 1000', () => {
        const values = [-1000, -999.99, -0.1, 0, 0.1, 999.99, 1000]
        values.forEach((deltaY) => {
          const event = new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY,
            deltaX: 0,
          })
          expect(event.deltaY).toBeGreaterThanOrEqual(-1000)
          expect(event.deltaY).toBeLessThanOrEqual(1000)
        })
      })

      it('should always have deltaX = 0', () => {
        const event = new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: 5.5,
          deltaX: 0,
        })
        expect(event.deltaX).toBe(0)
      })
    })

    describe('Mouse input validation', () => {
      it('should accept float deltaX values in range -1000 to 1000', () => {
        const values = [-1000, -500.5, 0, 500.5, 1000]
        values.forEach((deltaX) => {
          const event = new WheelEvent('wheel', {
            deltaY: 120,
            deltaX,
          })
          expect(event.deltaX).toBeGreaterThanOrEqual(-1000)
          expect(event.deltaX).toBeLessThanOrEqual(1000)
        })
      })

      it('should have deltaY >= 60 for Windows/Mac mouse', () => {
        const values = [60, 60.1, 80, 120, 240]
        values.forEach((deltaY) => {
          const event = new WheelEvent('wheel', {
            deltaY,
            deltaX: 0,
          })
          expect(event.deltaY).toBeGreaterThanOrEqual(60)
        })
      })

      it('should have integer deltaY as multiples of 10 or 15 for Linux', () => {
        const base10Values = [10, 20, 30, 40, 50, -10, -20, -30]
        base10Values.forEach((deltaY) => {
          expect(Number.isInteger(deltaY)).toBe(true)
          expect(remainderWithoutNegativeZero(deltaY, 10)).toBe(0)
        })

        const base15Values = [15, 30, 45, 60, -15, -30, -45]
        base15Values.forEach((deltaY) => {
          expect(Number.isInteger(deltaY)).toBe(true)
          expect(remainderWithoutNegativeZero(deltaY, 15)).toBe(0)
        })
      })
    })

    describe('Float vs Integer understanding', () => {
      it('should recognize that integers are valid float values', () => {
        const integerValues = [0, 1, -1, 10, -10, 100]
        integerValues.forEach((value) => {
          expect(Number.isInteger(value)).toBe(true)
          expect(typeof value === 'number').toBe(true)
        })
      })

      it('should recognize that decimals are NOT valid integer values', () => {
        const decimalValues = [0.1, -0.1, 10.5, -10.5, 99.99]
        decimalValues.forEach((value) => {
          expect(Number.isInteger(value)).toBe(false)
          expect(typeof value === 'number').toBe(true)
        })
      })

      it('should correctly validate pinch-to-zoom deltaY as float', () => {
        const validValues = [0, 1, -1, 0.5, -0.5, 999, -999, 500.123]
        validValues.forEach((value) => {
          const event = new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY: value,
            deltaX: 0,
          })
          expect(typeof event.deltaY === 'number').toBe(true)
          expect(event.deltaY >= -1000 && event.deltaY <= 1000).toBe(true)
        })
      })
    })
  })
})
