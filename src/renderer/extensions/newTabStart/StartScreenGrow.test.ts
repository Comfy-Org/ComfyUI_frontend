import { render, screen } from '@testing-library/vue'
import { fromAny } from '@total-typescript/shoehorn'
import * as VueUse from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'

import StartScreenGrow from './StartScreenGrow.vue'

const observer: {
  onResize: ((entries: ResizeObserverEntry[]) => void) | undefined
  motion: 'reduce' | 'no-preference'
} = { onResize: undefined, motion: 'no-preference' }

vi.mock(import('@vueuse/core'), { spy: true })

function resizeTo(height: number): void {
  observer.onResize?.([
    fromAny<ResizeObserverEntry, unknown>({
      borderBoxSize: [{ blockSize: height }],
    }),
  ])
}

const grow = () => screen.getByTestId('new-tab-start-grow')

async function settle(): Promise<void> {
  await nextTick()
  await nextTick()
}

function fireTransition(
  type: 'transitionend' | 'transitioncancel',
  propertyName = 'height',
): void {
  const event = new Event(type)
  Object.defineProperty(event, 'propertyName', { value: propertyName })
  grow().dispatchEvent(event)
}

beforeEach(() => {
  observer.motion = 'no-preference'
  vi.mocked(VueUse.useResizeObserver).mockImplementation(
    (_target, callback) => {
      observer.onResize = (entries) => callback(entries, {} as ResizeObserver)
      return { stop: () => {}, isSupported: computed(() => true) }
    },
  )
  vi.mocked(VueUse.usePreferredReducedMotion).mockImplementation(() =>
    computed(() => observer.motion),
  )
})

describe('StartScreenGrow', () => {
  it.for(['transitionend', 'transitioncancel'] as const)(
    'clips only while growing, ignores non-height transitions, and clears on %s',
    async (endType) => {
      render(StartScreenGrow, { slots: { default: '<p>content</p>' } })
      resizeTo(48)
      await settle()
      expect(grow()).not.toHaveClass('overflow-hidden')
      expect(grow().style.height).toBe('')

      resizeTo(120)
      await settle()
      expect(grow()).toHaveClass('overflow-hidden')
      expect(grow().style.height).toBe('120px')

      fireTransition('transitionend', 'opacity')
      await nextTick()
      expect(grow()).toHaveClass('overflow-hidden')

      fireTransition(endType)
      await nextTick()
      expect(grow()).not.toHaveClass('overflow-hidden')
      expect(grow().style.height).toBe('')
    },
  )

  it('never clips under reduced motion', async () => {
    observer.motion = 'reduce'
    render(StartScreenGrow, { slots: { default: '<p>content</p>' } })
    resizeTo(48)
    resizeTo(120)
    await settle()

    expect(grow()).not.toHaveClass('overflow-hidden')
    expect(grow().style.height).toBe('')
  })
})
