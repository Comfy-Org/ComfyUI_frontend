import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as VueUse from '@vueuse/core'
import { computed, nextTick } from 'vue'

import StartScreenGrow from './StartScreenGrow.vue'

const observer: {
  onResize: ((entries: ResizeObserverEntry[]) => void) | undefined
  motion: 'reduce' | 'no-preference'
} = { onResize: undefined, motion: 'no-preference' }

vi.mock(import('@vueuse/core'), { spy: true })

function resizeTo(height: number): void {
  observer.onResize?.([
    { borderBoxSize: [{ blockSize: height }] } as unknown as ResizeObserverEntry
  ])
}

function grow(): HTMLElement {
  return screen.getByTestId('new-tab-start-grow')
}

async function settle(): Promise<void> {
  await nextTick()
  await nextTick()
}

function endTransition(propertyName = 'height'): void {
  const event = new Event('transitionend')
  Object.defineProperty(event, 'propertyName', { value: propertyName })
  grow().dispatchEvent(event)
}

function mount(): void {
  render(StartScreenGrow, { slots: { default: '<p>content</p>' } })
}

beforeEach(() => {
  observer.motion = 'no-preference'
  vi.mocked(VueUse.useResizeObserver).mockImplementation(
    (_target, callback) => {
      observer.onResize = (entries) => callback(entries, {} as ResizeObserver)
      return { stop: () => {}, isSupported: computed(() => true) }
    }
  )
  vi.mocked(VueUse.usePreferredReducedMotion).mockImplementation(() =>
    computed(() => observer.motion)
  )
})

describe('StartScreenGrow', () => {
  it('does not clip or fix its height at rest', async () => {
    mount()
    resizeTo(48)
    await settle()

    expect(grow()).not.toHaveClass('overflow-hidden')
    expect(grow().style.height).toBe('')
  })

  it('clips and animates its height only while the content grows', async () => {
    mount()
    resizeTo(48)
    resizeTo(120)
    await settle()

    expect(grow()).toHaveClass('overflow-hidden')
    expect(grow().style.height).toBe('120px')

    endTransition()
    await nextTick()

    expect(grow()).not.toHaveClass('overflow-hidden')
    expect(grow().style.height).toBe('')
  })

  it('ignores the end of other transitions', async () => {
    mount()
    resizeTo(48)
    resizeTo(120)
    await settle()

    endTransition('opacity')
    await nextTick()

    expect(grow()).toHaveClass('overflow-hidden')
  })

  it('stops clipping when the transition is cancelled', async () => {
    mount()
    resizeTo(48)
    resizeTo(120)
    await settle()

    const event = new Event('transitioncancel')
    Object.defineProperty(event, 'propertyName', { value: 'height' })
    grow().dispatchEvent(event)
    await nextTick()

    expect(grow()).not.toHaveClass('overflow-hidden')
  })

  it('never clips under reduced motion', async () => {
    observer.motion = 'reduce'
    mount()
    resizeTo(48)
    resizeTo(120)
    await settle()

    expect(grow()).not.toHaveClass('overflow-hidden')
    expect(grow().style.height).toBe('')
  })
})
