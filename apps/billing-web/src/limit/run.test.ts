import type { AutoReloadSettings } from '@comfyorg/account-core/billing'

import type { Fixture } from '@/limit/fixture'
import type { Owner } from '@/limit/owner'
import { key, previewPlan, saveOnce } from '@/limit/run'

function skippedOwner(fixture: Fixture, floor: number): Owner {
  const team = fixture === 'Team'
  const settings: AutoReloadSettings = {
    auto_top_up_conflict: false,
    card_expiry: null,
    configured: true,
    cycle_resets_at: '2027-02-01T00:00:00Z',
    declined_payment_method: null,
    disabled_reason: null,
    enabled: true,
    last_failure_at: null,
    last_failure_reason: null,
    last_skipped_reload: {
      id: 'synthetic',
      skipped_at: '2027-01-01T00:00:00Z',
      action: 'change_monthly_limit',
      reason: 'monthly_limit',
      attempted_total_cents: 2173,
      remaining_limit_cents: 2172,
    },
    max_monthly_budget_cents: 100000,
    max_reload_credits: 100000,
    min_reload_credits: 1000,
    monthly_budget_cents: 2172,
    monthly_budget_is_default: false,
    monthly_limit_includes_tax: true,
    paused_by_budget: team,
    paused_by_budget_remainder: team,
    paused_by_decline: false,
    reload_amount_cents: team ? 2000 : 1527,
    reload_credits: team ? 4219 : 3220,
    spent_this_cycle_cents: 0,
    status: team ? 'paused_by_budget' : 'on',
    target_credits: floor + 4220,
    threshold_credits: floor + (team ? 1 : 1000),
  }
  return {
    fixture,
    settings,
    available: true,
    setup: 'ready',
    verify: vi.fn(),
    preview: async (_threshold, target, budget) => ({
      balance_after_credits: BigInt(target),
      charge_credits: target - floor,
      charge_cents: Math.ceil(((target - floor) * 100) / 211),
      charges_now: target - floor === 4220,
      capped: false,
      monthly_budget_remaining_cents: BigInt(budget),
      not_charging_reason: target - floor === 4220 ? null : 'monthly_budget',
    }),
    save: async (enabled, _threshold, _target, budget) => ({
      ...settings,
      enabled,
      monthly_budget_cents: budget,
    }),
  }
}

beforeEach(() => {
  vi.stubGlobal('navigator', {
    locks: {
      request: (
        _key: string,
        _options: unknown,
        callback: (lock: object) => Promise<unknown>,
      ) => callback({}),
    },
  })
})
afterEach(() => localStorage.clear())

async function submit(owner: Owner) {
  const before = localStorage.getItem(key(owner))
  const plan = await previewPlan(owner)
  await saveOnce(owner, plan, 'save', before, false)
  return plan.step
}

it.for([
  { fixture: 'Standard', threshold: 4123 },
  { fixture: 'Team', threshold: 3124 },
] as const)(
  'keeps $fixture at 2172 for two distinct saves before the one-cent increase',
  async ({ fixture, threshold }) => {
    const owner = skippedOwner(fixture, 3123)
    const save = vi.spyOn(owner, 'save')
    const slot = key(owner)
    localStorage.setItem(slot, 'C2:3123')
    const stale = await previewPlan(owner)
    expect(await submit(owner)).toBe('C7a')
    await expect(
      saveOnce(owner, stale, 'save', 'C2:3123', false),
    ).rejects.toThrow()
    expect(await submit(owner)).toBe('C7b')
    expect(await submit(owner)).toBe('C3')
    await expect(previewPlan(owner)).rejects.toThrow()
    expect(save.mock.calls).toEqual(
      [2172, 2172, 2173].map((budget) => [true, threshold, 7343, budget]),
    )
  },
)

it('stops on a changed notice between C7 saves', async () => {
  const owner = skippedOwner('Team', 123)
  const before = 'C2:123'
  localStorage.setItem(key(owner), before)
  await saveOnce(owner, await previewPlan(owner), 'save', before, false)
  const skip = owner.settings.last_skipped_reload
  assert.exists(skip)
  skip.id = 'another'
  await expect(previewPlan(owner)).rejects.toThrow()
})

it.for(['pending', 'disabled'])(
  'requires reconciliation for %s and allows disabling without eligibility',
  async (marker) => {
    const owner = skippedOwner('Standard', 0)
    owner.available = false
    const preview = vi.spyOn(owner, 'preview')
    const save = vi.spyOn(owner, 'save')
    localStorage.setItem(key(owner), marker)
    await expect(
      saveOnce(owner, undefined, 'disable', marker, false),
    ).rejects.toThrow()
    await saveOnce(owner, undefined, 'disable', marker, true)
    expect(preview).not.toHaveBeenCalled()
    expect(save.mock.calls).toEqual([[false, 1000, 4220, 2172]])
  },
)

it('never repeats an uncertain disable', async () => {
  const owner = skippedOwner('Team', 0)
  const save = vi.spyOn(owner, 'save').mockRejectedValue(new Error())
  await expect(
    saveOnce(owner, undefined, 'disable', null, false),
  ).rejects.toThrow()
  await expect(
    saveOnce(
      owner,
      undefined,
      'disable',
      localStorage.getItem(key(owner)),
      true,
    ),
  ).rejects.toThrow()
  expect(save).toHaveBeenCalledTimes(1)
})
