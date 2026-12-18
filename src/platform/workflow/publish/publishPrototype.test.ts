import { describe, expect, it } from 'vitest'

import {
  FAIL_AT,
  buildView,
  isValidEmail,
  parseEmails,
  resolvePrototypeGate
} from '@/platform/workflow/publish/publishPrototype'

describe('buildView', () => {
  it('starts on the custom nodes step with nothing done', () => {
    const view = buildView({ elapsedMs: 0, buildSeconds: 10, fails: false })
    expect(view.progress).toBe(0)
    expect(view.currentStep).toBe('nodes')
    expect(view.steps.map((step) => step.state)).toEqual([
      'running',
      'waiting',
      'waiting',
      'waiting',
      'waiting'
    ])
  })

  it('reports the running step and time left midway', () => {
    const view = buildView({ elapsedMs: 5000, buildSeconds: 10, fails: false })
    expect(view.currentStep).toBe('upload')
    expect(view.secondsLeft).toBe(5)
    expect(view.finished).toBe(false)
  })

  it('finishes with every step done', () => {
    const view = buildView({
      elapsedMs: 12_000,
      buildSeconds: 10,
      fails: false
    })
    expect(view.finished).toBe(true)
    expect(view.steps.every((step) => step.state === 'done')).toBe(true)
  })

  it('stops at the failure point on the step that was running', () => {
    const view = buildView({ elapsedMs: 9000, buildSeconds: 10, fails: true })
    expect(view.failed).toBe(true)
    expect(view.progress).toBe(FAIL_AT)
    expect(view.steps.find((step) => step.state === 'failed')?.id).toBe('build')
    expect(view.finished).toBe(false)
  })
})

describe('invite emails', () => {
  it('splits on commas, spaces and semicolons and keeps valid addresses', () => {
    expect(
      parseEmails('a@x.io, b@y.io;bad  c@z.io').filter(isValidEmail)
    ).toEqual(['a@x.io', 'b@y.io', 'c@z.io'])
  })
})

describe('resolvePrototypeGate', () => {
  it.for([
    {
      search: '?publishPrototype=1',
      stored: '0',
      dev: false,
      on: true,
      persist: '1'
    },
    {
      search: '?publishPrototype=0',
      stored: '1',
      dev: true,
      on: false,
      persist: '0'
    },
    { search: '', stored: '1', dev: false, on: true, persist: null },
    { search: '', stored: null, dev: true, on: true, persist: null },
    { search: '', stored: null, dev: false, on: false, persist: null }
  ])(
    'search $search, stored $stored, dev $dev -> $on',
    ({ search, stored, dev, on, persist }) => {
      expect(resolvePrototypeGate({ search, stored, isDev: dev })).toEqual({
        enabled: on,
        persist
      })
    }
  )
})
