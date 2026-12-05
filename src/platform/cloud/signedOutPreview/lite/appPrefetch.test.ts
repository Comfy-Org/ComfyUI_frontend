import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  NO_IDLE_DELAY_MS,
  prefetchApp
} from '@/platform/cloud/signedOutPreview/lite/appPrefetch'

const APP_FILES = [
  '/assets/index-a1.js',
  '/assets/index-a1.css',
  '/assets/GraphView-d4.js'
]

function writeList(text: string) {
  const list = document.createElement('script')
  list.type = 'application/json'
  list.id = 'lite-app-files'
  list.textContent = text
  document.head.append(list)
}

function listAppFiles(files: unknown[]) {
  writeList(JSON.stringify(files))
}

function addedLinks() {
  return [...document.head.querySelectorAll('link')].map((link) => ({
    rel: link.rel,
    as: link.getAttribute('as'),
    href: link.getAttribute('href'),
    crossorigin: link.getAttribute('crossorigin')
  }))
}

function stubIdle() {
  const idle = vi.fn<typeof requestIdleCallback>(() => 1)
  vi.stubGlobal('requestIdleCallback', idle)
  return {
    idle,
    reachIdle: () =>
      idle.mock.lastCall?.[0]({ didTimeout: false, timeRemaining: () => 50 })
  }
}

function supportPrefetch() {
  const relList: DOMTokenList = Object.getPrototypeOf(
    document.createElement('link').relList
  )
  vi.spyOn(relList, 'supports').mockReturnValue(true)
}

beforeEach(() => {
  document.head.replaceChildren()
})

describe('prefetchApp', () => {
  it('adds a prefetch link for each listed file only once the browser is idle', () => {
    supportPrefetch()
    listAppFiles(APP_FILES)
    const { reachIdle } = stubIdle()

    prefetchApp(document)
    expect(addedLinks()).toEqual([])

    reachIdle()

    expect(addedLinks()).toEqual([
      {
        rel: 'prefetch',
        as: 'script',
        href: '/assets/index-a1.js',
        crossorigin: 'anonymous'
      },
      {
        rel: 'prefetch',
        as: 'style',
        href: '/assets/index-a1.css',
        crossorigin: 'anonymous'
      },
      {
        rel: 'prefetch',
        as: 'script',
        href: '/assets/GraphView-d4.js',
        crossorigin: 'anonymous'
      }
    ])
  })

  it('preloads scripts as modules and styles as styles where the browser has no prefetch', () => {
    listAppFiles(APP_FILES)
    const { reachIdle } = stubIdle()

    prefetchApp(document)
    reachIdle()

    expect(addedLinks().map(({ rel, as }) => ({ rel, as }))).toEqual([
      { rel: 'modulepreload', as: null },
      { rel: 'preload', as: 'style' },
      { rel: 'modulepreload', as: null }
    ])
  })

  it('waits a moment instead where the browser has no idle callback', () => {
    supportPrefetch()
    listAppFiles(APP_FILES)
    vi.stubGlobal('requestIdleCallback', undefined)

    prefetchApp(document)
    vi.advanceTimersByTime(NO_IDLE_DELAY_MS - 1)
    expect(addedLinks()).toEqual([])

    vi.advanceTimersByTime(1)

    expect(addedLinks().map(({ href }) => href)).toEqual(APP_FILES)
  })

  it('downloads nothing when the visitor asks to save data', () => {
    supportPrefetch()
    listAppFiles(APP_FILES)
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    const { idle } = stubIdle()

    prefetchApp(document)
    vi.runAllTimers()

    expect(idle).not.toHaveBeenCalled()
    expect(addedLinks()).toEqual([])
  })

  it('skips anything in the list that is not a script or style under /assets/', () => {
    supportPrefetch()
    listAppFiles([
      '/assets/index-a1.js',
      '/api/object_info',
      '/extensions/core/custom.js',
      '/assets/logo-k1.png',
      'https://evil.example/assets/x.js',
      7
    ])
    const { reachIdle } = stubIdle()

    prefetchApp(document)
    reachIdle()

    expect(addedLinks().map(({ href }) => href)).toEqual([
      '/assets/index-a1.js'
    ])
  })

  it.for([
    { name: 'there is no list', text: null },
    { name: 'the list is not JSON', text: '{' },
    { name: 'the list is not an array', text: '{"a":1}' }
  ])('adds nothing when $name', ({ text }) => {
    if (text !== null) writeList(text)
    const { idle } = stubIdle()

    prefetchApp(document)

    expect(idle).not.toHaveBeenCalled()
    expect(addedLinks()).toEqual([])
  })
})
