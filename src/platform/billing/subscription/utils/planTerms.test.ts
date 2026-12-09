import { describe, expect, it } from 'vitest'

import enMessages from '@/locales/en/main.json'
import {
  SELF_SERVE_YEARLY_SAVING_PERCENT,
  formatMaxRuntime,
  formatUsd,
  maxRuntimePerJob,
  teamPlanLines
} from '@/platform/billing/subscription/utils/planTerms'

const translate = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key

describe('formatMaxRuntime', () => {
  it.for([
    [10, 'subscription.duration.minutes:{"count":10}'],
    [30, 'subscription.duration.minutes:{"count":30}'],
    [60, 'subscription.duration.hours:{"count":1}'],
    [300, 'subscription.duration.hours:{"count":5}']
  ] as const)('formats %i minutes as %s', ([minutes, expected]) => {
    expect(formatMaxRuntime(minutes, translate)).toBe(expected)
  })
})

describe('maxRuntimePerJob', () => {
  it.for([
    [30, 'subscription.planTerms.runtimeMinutes:{"count":30}'],
    [120, 'subscription.planTerms.runtimeHours:{"count":2}']
  ] as const)('formats %i minutes as %s', ([minutes, expected]) => {
    expect(maxRuntimePerJob(minutes, translate)).toBe(expected)
  })
})

describe('formatUsd', () => {
  it.for([
    [20, '$20'],
    [39.375, '$39.38'],
    [472.5, '$472.50'],
    [1440, '$1,440']
  ] as const)('formats %f as %s', ([value, expected]) => {
    expect(formatUsd(value)).toBe(expected)
  })
})

describe('plan terms from the catalog', () => {
  it('saves 20% on yearly self-serve billing', () => {
    expect(SELF_SERVE_YEARLY_SAVING_PERCENT).toBe(20)
  })

  it('lists the Team plan lines with its workspace jobs and runtime', () => {
    expect(teamPlanLines(translate)).toEqual([
      'subscription.planTerms.unlimitedMembers',
      'subscription.planTerms.workspaceParallelJobs:{"count":25}',
      'subscription.planTerms.runtimeHours:{"count":5}',
      'subscription.planTerms.sharedCreditPool',
      'subscription.planTerms.spendControls',
      'subscription.planTerms.projects',
      'subscription.planTerms.rolePermissions'
    ])
  })
})

const PLAN_NUMBER_PATTERNS = [
  /\$\d{2,}|\$\d+[.,]\d/,
  /\d[\d,.]*\s*(%|credits?\b|mins?\b|minutes?\b|hrs?\b|hours?\b|parallel|jobs?\b|members?\b|seats?\b|videos?\b|generations?\b)/i,
  /\d+-(minute|hour)/i,
  /\b\d{1,3}(,\d{3})+\b/
]

const NOT_PLAN_TERMS = new Set([
  'subscription.cancelFlow.confirm.features.customNodes.description'
])

function pricingSurfaceStrings(): [string, string][] {
  const entries: [string, string][] = []
  const walk = (node: unknown, path: string) => {
    if (typeof node === 'string') entries.push([path, node])
    else if (node && typeof node === 'object')
      for (const [key, child] of Object.entries(node))
        walk(child, `${path}.${key}`)
  }
  walk(enMessages.subscription, 'subscription')
  walk(enMessages.actionbar, 'actionbar')
  walk(enMessages.errorCatalog.runtimeErrors.timeout, 'timeout')
  return entries.filter(([path]) => !NOT_PLAN_TERMS.has(path))
}

describe('en pricing strings', () => {
  it('take plan numbers as params instead of hardcoding them', () => {
    const hardcoded = pricingSurfaceStrings().filter(([, text]) =>
      PLAN_NUMBER_PATTERNS.some((pattern) => pattern.test(text))
    )
    expect(hardcoded).toEqual([])
  })
})
