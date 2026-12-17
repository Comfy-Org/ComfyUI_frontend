import { describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  autoTopUpCard,
  loadedAutoTopUp
} from '@/platform/billing/composables/__mocks__/useBillingAutoTopUpCard'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'

import { useAutoTopUpTaxFacts } from './useAutoTopUpTaxFacts'

vi.mock(import('@/platform/billing/composables/useBillingAutoTopUpCard'))
vi.mock(import('@/composables/useFeatureFlags'))

type CardState = ReturnType<typeof loadedAutoTopUp>

const BLOCKED_AT_21_72 = {
  reason: 'monthly_limit',
  attempted_total_cents: 2173,
  remaining_limit_cents: 2172,
  action: 'change_monthly_limit'
}

function withServed(fields: Record<string, unknown>): CardState {
  const loaded = loadedAutoTopUp('on')
  if (loaded.kind !== 'loaded') throw new Error('expected loaded settings')
  return { kind: 'loaded', settings: { ...loaded.settings, ...fields } }
}

const SERVED_WITH_TAX = {
  monthly_budget_includes_tax: true,
  last_skipped_reload: BLOCKED_AT_21_72
}

function readFacts(initial: CardState, { flagOn = true } = {}) {
  vi.mocked(useFeatureFlags().flags).autoTopUpTaxNoticeEnabled = flagOn
  const state = ref<CardState>(initial)
  vi.mocked(useBillingAutoTopUpCard).mockReturnValue({
    ...autoTopUpCard(),
    state: computed(() => state.value)
  })
  return { state, facts: useAutoTopUpTaxFacts() }
}

describe('useAutoTopUpTaxFacts', () => {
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
      withServed({ monthly_budget_includes_tax: true })
    )

    expect(facts.limitIncludesTax.value).toBe(true)
  })

  it.for([
    {
      case: '$21.73 with $21.72 remaining is skipped',
      served: BLOCKED_AT_21_72,
      skipped: BLOCKED_AT_21_72
    },
    {
      case: '$21.73 with $21.73 remaining is charged',
      served: null,
      skipped: null
    },
    {
      case: 'a missing billing address is skipped',
      served: {
        reason: 'billing_address_missing',
        action: 'update_billing_address'
      },
      skipped: {
        reason: 'billing_address_missing',
        action: 'update_billing_address'
      }
    },
    {
      case: 'an unknown reason is ignored',
      served: { reason: 'tax_unavailable', action: null },
      skipped: null
    },
    {
      case: 'an amount that is not whole cents is ignored',
      served: { ...BLOCKED_AT_21_72, attempted_total_cents: 21.73 },
      skipped: null
    }
  ])('$case', ({ served, skipped }) => {
    const { facts } = readFacts(
      withServed({
        monthly_budget_includes_tax: true,
        last_skipped_reload: served
      })
    )

    expect(facts.skippedReload.value).toEqual(skipped)
  })

  it('drops the previous workspace skipped reload while the next workspace reads', () => {
    const { state, facts } = readFacts(
      withServed({
        monthly_budget_includes_tax: true,
        last_skipped_reload: BLOCKED_AT_21_72
      })
    )

    state.value = { kind: 'loading' }

    expect(facts.skippedReload.value).toBeNull()
    expect(facts.limitIncludesTax.value).toBe(false)
  })
})
