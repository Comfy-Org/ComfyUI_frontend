import {
  zGetBillingAutoReloadResponse,
  zSkippedAutoReload,
} from '@comfyorg/ingest-types/zod'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  autoTopUpCard,
  loadedAutoTopUp,
} from '@/platform/billing/composables/__mocks__/useBillingAutoTopUpCard'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'

import { useAutoTopUpTaxFacts } from './useAutoTopUpTaxFacts'

vi.mock(import('@/platform/billing/composables/useBillingAutoTopUpCard'))
vi.mock(import('@/composables/useFeatureFlags'))

type CardState = ReturnType<typeof loadedAutoTopUp>

const SKIP = { id: 'skip_1', skipped_at: '2027-01-14T08:00:00Z' }

const BLOCKED_AT_21_72 = {
  ...SKIP,
  reason: 'monthly_limit',
  attempted_total_cents: 2173,
  remaining_limit_cents: 2172,
  action: 'change_monthly_limit',
}

const MISSING_ADDRESS = {
  ...SKIP,
  reason: 'billing_address_missing',
  action: 'update_billing_address',
}

function withServed(fields: Record<string, unknown>): CardState {
  const loaded = loadedAutoTopUp('on')
  if (loaded.kind !== 'loaded') throw new Error('expected loaded settings')
  return { kind: 'loaded', settings: { ...loaded.settings, ...fields } }
}

const SERVED_WITH_TAX = {
  monthly_limit_includes_tax: true,
  last_skipped_reload: BLOCKED_AT_21_72,
}

function readFacts(initial: CardState, { flagOn = true } = {}) {
  vi.mocked(useFeatureFlags().flags).autoTopUpTaxNoticeEnabled = flagOn
  const state = ref<CardState>(initial)
  vi.mocked(useBillingAutoTopUpCard).mockReturnValue({
    ...autoTopUpCard(),
    state: computed(() => state.value),
  })
  return { state, facts: useAutoTopUpTaxFacts() }
}

describe('useAutoTopUpTaxFacts', () => {
  it.for([
    { fixture: 'over-limit skip', skip: BLOCKED_AT_21_72 },
    { fixture: 'missing-address skip', skip: MISSING_ADDRESS },
    {
      fixture: 'null-action skip',
      skip: { ...BLOCKED_AT_21_72, action: null },
    },
  ])(
    'the $fixture fixture matches the generated SkippedAutoReload contract',
    ({ skip }) => {
      expect(zSkippedAutoReload.safeParse(skip).error).toBeUndefined()
    },
  )

  it('the served settings fixture matches the generated auto top-up response contract', () => {
    const served = withServed(SERVED_WITH_TAX)
    if (served.kind !== 'loaded') throw new Error('expected loaded settings')

    expect(
      zGetBillingAutoReloadResponse.safeParse(served.settings).error,
    ).toBeUndefined()
  })

  it('ignores the served tax fields with auto_top_up_tax_notice_enabled off, so the card and notice stay as today', () => {
    const { facts } = readFacts(withServed(SERVED_WITH_TAX), { flagOn: false })

    expect(facts.limitIncludesTax.value).toBe(false)
    expect(facts.skippedReload.value).toBeNull()
  })

  it('renders the served tax fields as received with auto_top_up_tax_notice_enabled on', () => {
    const { facts } = readFacts(withServed(SERVED_WITH_TAX))

    expect(facts.limitIncludesTax.value).toBe(true)
    expect(facts.skippedReload.value).toEqual(BLOCKED_AT_21_72)
  })

  it('reads no tax wording and no skipped reload from settings without the proposed fields', () => {
    const { facts } = readFacts(loadedAutoTopUp('on'))

    expect(facts.limitIncludesTax.value).toBe(false)
    expect(facts.skippedReload.value).toBeNull()
  })

  it('reads the tax-inclusive limit as served', () => {
    const { facts } = readFacts(
      withServed({ monthly_limit_includes_tax: true }),
    )

    expect(facts.limitIncludesTax.value).toBe(true)
  })

  it.for([
    {
      case: '$21.73 with $21.72 remaining is skipped',
      served: BLOCKED_AT_21_72,
      skipped: BLOCKED_AT_21_72,
    },
    {
      case: '$21.73 with $21.73 remaining is charged',
      served: null,
      skipped: null,
    },
    {
      case: 'a missing billing address is skipped',
      served: MISSING_ADDRESS,
      skipped: MISSING_ADDRESS,
    },
    {
      case: 'a skip billing permits no fix for keeps a null action',
      served: { ...BLOCKED_AT_21_72, action: null },
      skipped: { ...BLOCKED_AT_21_72, action: null },
    },
    {
      case: 'a skip without an id is ignored',
      served: { ...BLOCKED_AT_21_72, id: undefined },
      skipped: null,
    },
    {
      case: 'a skip without a time is ignored',
      served: { ...BLOCKED_AT_21_72, skipped_at: 'yesterday' },
      skipped: null,
    },
    {
      case: 'an unknown reason is ignored',
      served: { ...SKIP, reason: 'tax_unavailable', action: null },
      skipped: null,
    },
    {
      case: 'an amount that is not whole cents is ignored',
      served: { ...BLOCKED_AT_21_72, attempted_total_cents: 21.73 },
      skipped: null,
    },
  ])('$case', ({ served, skipped }) => {
    const { facts } = readFacts(
      withServed({
        monthly_limit_includes_tax: true,
        last_skipped_reload: served,
      }),
    )

    expect(facts.skippedReload.value).toEqual(skipped)
  })

  it('reads no tax wording and no skipped reload from settings that are not an object', () => {
    const { facts } = readFacts(fromAny({ kind: 'loaded', settings: [] }))

    expect(facts.limitIncludesTax.value).toBe(false)
    expect(facts.skippedReload.value).toBeNull()
  })

  it('drops the previous workspace skipped reload while the next workspace reads', () => {
    const { state, facts } = readFacts(
      withServed({
        monthly_limit_includes_tax: true,
        last_skipped_reload: BLOCKED_AT_21_72,
      }),
    )

    state.value = { kind: 'loading' }

    expect(facts.skippedReload.value).toBeNull()
    expect(facts.limitIncludesTax.value).toBe(false)
  })
})
