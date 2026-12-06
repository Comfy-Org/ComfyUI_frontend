import { describe, expect, expectTypeOf, it } from 'vitest'

import type { CHECKOUT_JOURNEY_EVENT_NAME_BY_PHASE } from '@comfyorg/account-core/billing'
import type {
  BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT,
  SESSION_TELEMETRY_EVENT
} from '@comfyorg/account-core/telemetry'
import type {
  TelemetryEventName,
  TelemetryEvents
} from '@comfyorg/telemetry/types'

import type {
  BILLING_WEB_TEMPLATE_EVENTS,
  Baseline
} from './check-telemetry-events'
import {
  checkEventName,
  checkRegistry,
  compareBaselines,
  expiredExceptions,
  loadRegistry,
  readBaseline
} from './check-telemetry-events'

const rules = { requirePastTense: true, domains: null }

function baseline(overrides: Partial<Baseline> = {}): Baseline {
  return {
    rules,
    events: { 'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved' },
    exceptions: {},
    ...overrides
  }
}

describe('checkEventName', () => {
  it.for([
    'app:workflow_saved',
    'billing:checkout_started',
    'app:node_search_result_selected',
    'app:dialog_shown',
    'agent:workflow_bound',
    'app:user_logged_in',
    'app:user_opted_out'
  ])('accepts %s', (name) => {
    expect(checkEventName(name, rules)).toEqual([])
  })

  it.for([
    ['billing.cancel.intent', 'domain:object_verb'],
    ['workflow_saved', 'domain:object_verb'],
    ['app:Workflow_saved', 'domain:object_verb'],
    ['app:saved', 'domain:object_verb'],
    ['app:run_button_click', 'past tense'],
    ['app:checkout_succeed', 'past tense'],
    ['app:image_embed', 'past tense'],
    ['app:sign_in', 'past tense']
  ])('rejects %s', ([name, problem]) => {
    expect(checkEventName(name, rules).join()).toContain(problem)
  })

  it('allows present tense when the rule is off', () => {
    expect(
      checkEventName('app:run_button_click', {
        requirePastTense: false,
        domains: null
      })
    ).toEqual([])
  })

  it('restricts domains when a list is configured', () => {
    const fixed = { requirePastTense: true, domains: ['app'] }
    expect(checkEventName('app:workflow_saved', fixed)).toEqual([])
    expect(checkEventName('cloud:workflow_saved', fixed).join()).toContain(
      'domain "cloud"'
    )
  })
})

describe('checkRegistry', () => {
  it('passes when the registry matches the baseline', () => {
    expect(
      checkRegistry(
        { 'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved' },
        baseline()
      )
    ).toEqual([])
  })

  it('asks for a baseline entry when a key is new', () => {
    const problems = checkRegistry(
      {
        'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved',
        'TelemetryEvents.WORKFLOW_RENAMED': 'app:workflow_renamed'
      },
      baseline()
    )
    expect(problems).toEqual([
      expect.stringContaining('TelemetryEvents.WORKFLOW_RENAMED: not in')
    ])
  })

  it('rejects a new name that breaks the taxonomy', () => {
    const problems = checkRegistry(
      {
        'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved',
        'TelemetryEvents.WORKFLOW_RENAME': 'app:workflow_rename'
      },
      baseline({
        events: {
          'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved',
          'TelemetryEvents.WORKFLOW_RENAME': 'app:workflow_rename'
        }
      })
    )
    expect(problems.join()).toContain('app:workflow_rename: verb must be past')
  })

  it('reports a renamed value and a removed key', () => {
    expect(
      checkRegistry(
        { 'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_stored' },
        baseline()
      ).join()
    ).toContain('disagree')
    expect(checkRegistry({}, baseline()).join()).toContain(
      'no longer in the registry'
    )
  })

  it('exempts listed exceptions and PostHog-owned names', () => {
    const events = {
      'TelemetryEvents.RUN_BUTTON_CLICKED': 'app:run_button_click',
      'TelemetryEvents.IN_APP_SURVEY_SHOWN': 'survey shown',
      'TelemetryEvents.PAGEVIEW': '$pageview'
    }
    expect(
      checkRegistry(
        events,
        baseline({
          events,
          exceptions: {
            'app:run_button_click': {
              owner: '@robinjhuang',
              reason: 'Dashboards select it',
              sunset: '2027-06-05'
            }
          }
        })
      )
    ).toEqual([])
  })

  it('rejects an incomplete or orphaned exception', () => {
    const problems = checkRegistry(
      { 'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved' },
      baseline({
        exceptions: {
          'app:workflow_saved': {
            owner: '',
            reason: 'x',
            sunset: '2027-06-05'
          },
          'app:gone': { owner: '@a', reason: 'x', sunset: '2027-06-05' }
        }
      })
    )
    expect(problems.join('\n')).toContain('app:workflow_saved: exception needs')
    expect(problems.join('\n')).toContain('app:gone: exception for a name')
  })
})

describe('compareBaselines', () => {
  it('allows additions without the label', () => {
    const head = baseline({
      events: {
        'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved',
        'TelemetryEvents.WORKFLOW_RENAMED': 'app:workflow_renamed'
      }
    })
    expect(compareBaselines(baseline(), head)).toEqual([])
  })

  it('lists removals, renames, new exceptions and rule changes', () => {
    const base = baseline({
      events: {
        'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_saved',
        'TelemetryEvents.WORKFLOW_OPENED': 'app:workflow_opened'
      }
    })
    const head = baseline({
      rules: { requirePastTense: false, domains: null },
      events: { 'TelemetryEvents.WORKFLOW_SAVED': 'app:workflow_stored' },
      exceptions: {
        'app:workflow_stored': {
          owner: '@a',
          reason: 'x',
          sunset: '2027-06-05'
        }
      }
    })
    expect(compareBaselines(base, head)).toEqual([
      'renamed TelemetryEvents.WORKFLOW_SAVED from app:workflow_saved to app:workflow_stored',
      'removed TelemetryEvents.WORKFLOW_OPENED (app:workflow_opened)',
      'new exception app:workflow_stored',
      'changed naming rules'
    ])
  })
})

describe('compareBaselines on exceptions and rules', () => {
  const exception = { owner: '@a', reason: 'x', sunset: '2027-06-05' }
  const withException = baseline({
    exceptions: { 'app:workflow_saved': exception }
  })

  it.for([
    ['sunset', { ...exception, sunset: '2099-01-01' }],
    ['owner', { ...exception, owner: '@b' }],
    ['reason', { ...exception, reason: '' }]
  ] as const)('needs the label when an exception %s changes', ([, edited]) => {
    expect(
      compareBaselines(
        withException,
        baseline({ exceptions: { 'app:workflow_saved': edited } })
      )
    ).toEqual(['changed exception app:workflow_saved'])
  })

  it('ignores reordered rule keys and domains', () => {
    expect(
      compareBaselines(
        baseline({
          rules: { requirePastTense: true, domains: ['app', 'agent'] }
        }),
        baseline({
          rules: { domains: ['agent', 'app'], requirePastTense: true }
        })
      )
    ).toEqual([])
  })
})

describe('expiredExceptions', () => {
  it('lists exceptions past their sunset', () => {
    const withExceptions = baseline({
      exceptions: {
        'app:old': { owner: '@a', reason: 'x', sunset: '2027-01-01' },
        'app:new': { owner: '@b', reason: 'x', sunset: '2027-06-05' }
      }
    })
    expect(expiredExceptions(withExceptions, '2027-03-01')).toEqual([
      expect.stringContaining('app:old')
    ])
  })
})

describe('the checked-in baseline', () => {
  it('reads every constant a TelemetryEventName can come from', () => {
    type Values<T> = T[keyof T]
    type Registered =
      | Values<typeof TelemetryEvents>
      | Values<typeof CHECKOUT_JOURNEY_EVENT_NAME_BY_PHASE>
      | Values<typeof SESSION_TELEMETRY_EVENT>
      | Values<typeof BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT>
      | Values<typeof BILLING_WEB_TEMPLATE_EVENTS>
    expectTypeOf<TelemetryEventName>().toExtend<Registered>()
  })

  it('matches every event name the app can send', async () => {
    expect(checkRegistry(await loadRegistry(), readBaseline())).toEqual([])
  })
})
