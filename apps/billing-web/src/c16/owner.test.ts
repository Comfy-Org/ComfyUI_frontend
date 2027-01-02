import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'

import { createBillingI18n } from '@/i18n'

import C16Owner from './C16Owner.vue'
import { execute } from './run'
import { scenario } from './scenario'
import type { Bound } from './scope'

vi.mock(import('./pins'), () => import('./__fixtures__/pins'))

beforeEach(() => {
  vi.setSystemTime(new Date('2027-01-02T00:00:00Z'))
  let busy = false
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _key: string,
        _options: unknown,
        callback: (lock: object | null) => Promise<unknown>,
      ) => {
        if (busy) return callback(null)
        busy = true
        try {
          return await callback({})
        } finally {
          busy = false
        }
      },
    },
  })
})
afterEach(() => localStorage.clear())
const start = { kind: 'start' } as const

async function prepare(owner?: Bound) {
  const read = await execute(owner, start, 'read')
  const checked = await execute(owner, read, 'preview')
  expect(checked.kind).toBe('quoted')
  return checked
}

it('requires fresh consent for each change and shows only the exact C16 owner action', async () => {
  const env = scenario()
  const user = userEvent.setup()
  const owner = env.open()
  assert.exists(owner)
  render(C16Owner, {
    props: { owner },
    global: { plugins: [createBillingI18n()] },
  })
  await user.click(screen.getByRole('button', { name: 'Read settings' }))
  await user.click(await screen.findByRole('button', { name: 'Check preview' }))
  const enable = await screen.findByRole('button', {
    name: 'Enable C16 · $21.73',
  })
  expect(enable).toBeDisabled()
  expect(screen.queryByText(/C2|C7|21\.72/)).not.toBeInTheDocument()
  await user.click(
    screen.getByRole('checkbox', { name: /I verified the owner/ }),
  )
  await user.click(enable)
  const disable = await screen.findByRole('button', { name: 'Disable reloads' })
  expect(disable).toBeDisabled()
  expect(screen.getByRole('status')).toHaveTextContent(
    'Enabled settings read back',
  )
  await user.click(
    screen.getByRole('checkbox', { name: /I verified this workspace/ }),
  )
  await user.click(disable)
  expect(await screen.findByText(/Disabled settings read back/)).toBeVisible()
  expect(env.writes).toHaveLength(2)
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(screen.queryByText(/offline-c16|w-00000433/)).not.toBeInTheDocument()
})
it('enables each plan once then independently disables each after the same owner changes workspaces', async () => {
  const standard = scenario()
  const team = scenario('Team')
  const first = standard.open()
  const a = await execute(first, await prepare(first), 'enable', true)
  expect(a).toEqual({ kind: 'enabled', plan: 'Standard', spent: 0 })
  standard.change(team.control.scope)
  const second = team.open()
  const b = await execute(second, await prepare(second), 'enable', true)
  expect(b).toEqual({ kind: 'enabled', plan: 'Team', spent: 0 })
  expect((await execute(first, a, 'disable', true)).kind).toBe('hold')
  standard.change({ ...team.control.scope, workspaceId: standard.tab.bound })
  Object.assign(standard.settings, {
    status: 'paused_by_budget',
    paused_by_budget: true,
    spent_this_cycle_cents: 2173,
  })
  const back = standard.open()
  const counted = await execute(back, start, 'read')
  expect(counted).toEqual({ kind: 'enabled', plan: 'Standard', spent: 2173 })
  standard.rights.auto_top_up_enabled = false
  standard.rights.auto_top_up_setup = { state: 'frozen' }
  expect(await execute(back, counted, 'disable', true)).toEqual({
    kind: 'disabled',
    plan: 'Standard',
    spent: 2173,
  })
  expect(team.settings.enabled).toBe(true)
  expect((await execute(team.open(), b, 'disable', true)).kind).toBe('disabled')
  expect((await execute(standard.open(), start, 'read')).kind).toBe('disabled')
  expect((await execute(team.open(), start, 'read')).kind).toBe('disabled')
  expect(standard.writes).toEqual([
    {
      enabled: true,
      threshold_credits: 5201,
      target_credits: 8421,
      monthly_budget_cents: 2173,
    },
    {
      enabled: false,
      threshold_credits: 5201,
      target_credits: 8421,
      monthly_budget_cents: 2173,
    },
  ])
  expect(team.writes).toEqual([
    {
      enabled: true,
      threshold_credits: 42201,
      target_credits: 46420,
      monthly_budget_cents: 2173,
    },
    {
      enabled: false,
      threshold_credits: 42201,
      target_credits: 46420,
      monthly_budget_cents: 2173,
    },
  ])
  expect(standard.requests.filter((r) => r.includes('/preview?'))).toEqual(
    Array(2).fill(
      'GET /billing/auto-reload/preview?threshold_credits=5201&target_credits=8421&monthly_budget_cents=2173',
    ),
  )
})

it.for([
  {
    name: 'ordinary host',
    change: { href: 'https://billing.invalid/qa/c16-reload' },
  },
  {
    name: 'query',
    change: { href: 'https://sb122-tax-billing.comfy.org/qa/c16-reload?x=1' },
  },
  {
    name: 'fragment',
    change: { href: 'https://sb122-tax-billing.comfy.org/qa/c16-reload#x' },
  },
  { name: 'wrong Cloud', change: { cloud: 'https://shared.invalid' } },
  { name: 'non-test', change: { mode: 'production' } },
  { name: 'signed out', change: { authenticated: false } },
  { name: 'embedded', change: { topLevel: false } },
  { name: 'handoff', change: { handoff: true } },
  { name: 'unbound', change: { bound: undefined } },
  { name: 'billed workspace drift', change: { billedWorkspace: 'other' } },
  { name: 'billed user drift', change: { billedUid: 'other' } },
  { name: 'plan swap', change: { plan: 'Team' } },
  { name: 'missing worker pins', change: { workerPins: [] } },
])('refuses $name before sending any request', async ({ change }) => {
  const env = scenario()
  Object.assign(env.tab, change)
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect(env.requests).toEqual([])
})
it('refuses a different login after establishing the paired owner', async () => {
  expect((await execute(scenario('Team').open(), start, 'read')).kind).toBe(
    'ready',
  )
  const env = scenario()
  env.tab.billedUid = 'somebody-else'
  env.change({ ...env.control.scope, userId: 'somebody-else' })
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect(env.requests).toEqual(['GET /billing/capabilities'])
})
it('refuses an unrelated workspace even when billed and bound together', async () => {
  const env = scenario()
  const foreign = 'w-00000433-c016-4123-8754-000000000003'
  env.tab.billedWorkspace = foreign
  env.tab.bound = foreign
  env.change({ ...env.control.scope, workspaceId: foreign })
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect(env.requests).toEqual([])
})
it('rejects swapped worker pins even when both pin values are present', async () => {
  const env = scenario()
  env.tab.workerPins.reverse()
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect(env.requests).toEqual([])
})
it.for([
  {
    name: 'wrong canonical actor',
    change: {
      resolved_for: {
        user_id: 'other',
        workspace_id: 'w-00000433-c016-4123-8754-000000000001',
      },
    },
  },
  {
    name: 'wrong resolved workspace',
    change: {
      resolved_for: { user_id: 'offline-c16-subject', workspace_id: 'other' },
    },
  },
  { name: 'malformed permissions', change: { capabilities: {} } },
])('reads no settings for $name', async ({ change }) => {
  expect((await execute(scenario('Team').open(), start, 'read')).kind).toBe(
    'ready',
  )
  const env = scenario()
  Object.assign(env.rights, change)
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect(env.requests).toEqual(['GET /billing/capabilities'])
})
it.for([
  { role: 'owner', requests: ['GET /billing/capabilities'] },
  { role: 'member', requests: ['GET /billing/capabilities'] },
] as const)(
  'requires a positive management grant for $role',
  async ({ role, requests }) => {
    const env = scenario()
    env.change({ ...env.control.scope, role })
    env.rights.capabilities.can_manage_auto_top_up = false
    expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
    expect(env.requests).toEqual(requests)
  },
)
it.for([
  { name: 'configured', change: { configured: true } },
  { name: 'unclean opening spend', change: { spent_this_cycle_cents: 1 } },
  { name: 'wrong cycle', change: { cycle_resets_at: '2027-03-02T00:00:00Z' } },
  { name: 'decline', change: { paused_by_decline: true } },
  {
    name: 'missing tax fact',
    change: { monthly_limit_includes_tax: undefined },
  },
  { name: 'unfundable budget', change: { max_monthly_budget_cents: 2172 } },
  { name: 'wrong reload bounds', change: { max_reload_credits: 4219 } },
  {
    name: 'prior skip',
    change: { last_skipped_reload: { reason: 'monthly_limit' } },
  },
])('holds before a save on $name', async ({ change }) => {
  const env = scenario()
  const owner = env.open()
  const quote = await prepare(owner)
  Object.assign(env.settings, change)
  expect((await execute(owner, quote, 'enable', true)).kind).toBe('hold')
  expect(env.writes).toEqual([])
})
it.for([
  { name: 'wrong credits', change: { charge_credits: 4219 } },
  { name: 'changed balance', change: { balance_after_credits: 8420 } },
  { name: 'changed price', change: { charge_cents: 2001 } },
  { name: 'budget short', change: { monthly_budget_remaining_cents: 2172 } },
  {
    name: 'no remaining limit',
    change: { monthly_budget_remaining_cents: undefined },
  },
  { name: 'inactive', change: { charges_now: false } },
  { name: 'capped', change: { capped: true } },
  { name: 'charge blocked', change: { not_charging_reason: 'monthly_budget' } },
])(
  'rechecks the quote immediately before saving and stops on $name',
  async ({ change }) => {
    const env = scenario()
    const owner = env.open()
    const quote = await prepare(owner)
    Object.assign(env.quote, change)
    expect((await execute(owner, quote, 'enable', true)).kind).toBe('hold')
    expect(env.writes).toEqual([])
  },
)
it('drops the approved quote after a round trip through the other scope', async () => {
  const env = scenario()
  const owner = env.open()
  const quote = await prepare(owner)
  const current = env.control.scope
  env.control.afterPreview = () => {
    env.change(scenario('Team').control.scope)
    env.change(current)
  }
  expect((await execute(owner, quote, 'enable', true)).kind).toBe('hold')
  expect(env.writes).toEqual([])
})
it('requires the original plan even when the other scope has valid pins', async () => {
  const env = scenario('Team')
  const approved = await prepare(scenario().open())
  expect((await execute(env.open(), approved, 'enable', true)).kind).toBe(
    'hold',
  )
  expect(env.writes).toEqual([])
})
it('does not send anything on stale grant or lost permission during disable', async () => {
  const env = scenario()
  const owner = env.open()
  const approved = await prepare(owner)
  env.rights.capabilities.can_manage_auto_top_up = false
  expect((await execute(owner, approved, 'enable', true)).kind).toBe('hold')
  expect(env.writes).toEqual([])
  env.rights.capabilities.can_manage_auto_top_up = true
  const saved = await execute(owner, await prepare(owner), 'enable', true)
  env.rights.capabilities.can_manage_auto_top_up = false
  expect((await execute(owner, saved, 'disable', true)).kind).toBe('hold')
  expect(env.writes).toHaveLength(1)
})
it('prevents duplicate clicks and later stale or unconfirmed saves', async () => {
  const env = scenario()
  const owner = env.open()
  const approved = await prepare(owner)
  expect((await execute(owner, approved, 'enable')).kind).toBe('hold')
  const outcomes = await Promise.all([
    execute(owner, approved, 'enable', true),
    execute(owner, approved, 'enable', true),
  ])
  expect(outcomes.map((r) => r.kind)).toEqual(['enabled', 'hold'])
  expect((await execute(env.open(), approved, 'enable', true)).kind).toBe(
    'hold',
  )
  expect((await execute(owner, outcomes[0], 'disable')).kind).toBe('hold')
  expect(env.writes).toHaveLength(1)
})
it.for([
  { name: 'wrong spend', change: { spent_this_cycle_cents: 2174 } },
  { name: 'wrong terms', change: { monthly_budget_cents: 2172 } },
  { name: 'stale disabled read', change: { enabled: false } },
  {
    name: 'skip',
    change: { last_skipped_reload: { reason: 'monthly_limit' } },
  },
])(
  'holds a successful PUT followed by $name, without another enable in either workspace',
  async ({ change }) => {
    const env = scenario()
    const owner = env.open()
    const approved = await prepare(owner)
    env.control.afterPut = () => {
      env.control.readback = () => ({ ...env.settings, ...change })
    }
    expect((await execute(owner, approved, 'enable', true)).kind).toBe('hold')
    env.control.readback = () => env.settings
    expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
    expect((await execute(scenario('Team').open(), start, 'read')).kind).toBe(
      'hold',
    )
    expect((await execute(env.open(), approved, 'enable', true)).kind).toBe(
      'hold',
    )
    expect(env.writes).toHaveLength(1)
  },
)
it('never retries a lost PUT reply even if subsequent settings look enabled', async () => {
  const env = scenario()
  const owner = env.open()
  env.control.reply = () => {
    throw new Error('offline transport ended')
  }
  const approved = await prepare(owner)
  expect((await execute(owner, approved, 'enable', true)).kind).toBe('hold')
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect((await execute(env.open(), approved, 'enable', true)).kind).toBe(
    'hold',
  )
  expect(env.writes).toHaveLength(1)
})
it('preserves the verified peer disable while holding an uncertain disable', async () => {
  const a = scenario()
  const b = scenario('Team')
  const first = a.open()
  const second = b.open()
  const enabled = await execute(first, await prepare(first), 'enable', true)
  const peer = await execute(second, await prepare(second), 'enable', true)
  a.control.reply = () => undefined
  expect((await execute(first, enabled, 'disable', true)).kind).toBe('hold')
  expect((await execute(a.open(), enabled, 'disable', true)).kind).toBe('hold')
  expect(a.writes).toHaveLength(2)
  expect((await execute(second, peer, 'disable', true)).kind).toBe('disabled')
  expect(b.writes).toHaveLength(2)
})
it('requires a persisted pending marker before the sole save', async () => {
  const env = scenario()
  const owner = env.open()
  const approved = await prepare(owner)
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {})
  expect((await execute(owner, approved, 'enable', true)).kind).toBe('hold')
  expect(env.writes).toEqual([])
})

it.for([
  { name: 'absent', value: undefined },
  { name: 'null', value: null },
])(
  'holds when the default card state is $name',
  async ({ value: card_expiring_soon }) => {
    const env = scenario()
    env.settings.card_expiring_soon = card_expiring_soon
    env.settings.card_expiry = null
    expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
    expect(env.requests.every((request) => request.startsWith('GET '))).toBe(
      true,
    )
  },
)
it('holds a new charge appearing while disable is being acknowledged', async () => {
  const env = scenario()
  const owner = env.open()
  const enabled = await execute(owner, await prepare(owner), 'enable', true)
  env.control.afterPut = () => {
    env.settings.spent_this_cycle_cents = 2173
  }
  expect((await execute(owner, enabled, 'disable', true)).kind).toBe('hold')
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect(env.writes).toHaveLength(2)
})
it('holds stale zero spend after a confirmed counted disable', async () => {
  const env = scenario('Team')
  const owner = env.open()
  env.control.afterPut = () => {
    Object.assign(env.settings, {
      spent_this_cycle_cents: 2173,
      status: 'paused_by_budget',
      paused_by_budget: true,
    })
  }
  const enabled = await execute(owner, await prepare(owner), 'enable', true)
  expect(enabled).toEqual({ kind: 'enabled', spent: 2173, plan: 'Team' })
  env.control.afterPut = () => {}
  expect((await execute(owner, enabled, 'disable', true)).kind).toBe('disabled')
  env.settings.spent_this_cycle_cents = 0
  expect((await execute(env.open(), start, 'read')).kind).toBe('hold')
  expect(env.writes).toHaveLength(2)
})
it('will not retry an unmounted save even when a separate tab can read settings', async () => {
  const env = scenario()
  const owner = env.open()
  env.control.afterPut = () => env.page.abort()
  expect(
    (await execute(owner, await prepare(owner), 'enable', true)).kind,
  ).toBe('hold')
  const reopened = scenario()
  Object.assign(reopened.settings, env.settings)
  expect((await execute(reopened.open(), start, 'read')).kind).toBe('hold')
  expect(env.writes).toHaveLength(1)
})
it('refuses missing Web Locks before any attempted save', async () => {
  const env = scenario()
  const owner = env.open()
  const quote = await prepare(owner)
  vi.stubGlobal('navigator', {})
  expect((await execute(owner, quote, 'enable', true)).kind).toBe('hold')
  expect(env.writes).toHaveLength(0)
})

it.for([null, '2027-01-01T00:00:00Z', 'malformed'])(
  'requires a valid future cycle after first enable (%s)',
  async (reset) => {
    const env = scenario()
    const owner = env.open()
    env.control.reply = () => ({ ...env.settings, cycle_resets_at: reset })
    expect(
      (await execute(owner, await prepare(owner), 'enable', true)).kind,
    ).toBe('hold')
    expect(env.writes).toHaveLength(1)
  },
)
it('rejects a valid but different cycle from the immediate readback and holds without disable', async () => {
  const env = scenario()
  const owner = env.open()
  const approved = await prepare(owner)
  env.control.afterPut = () => {
    env.settings.cycle_resets_at = '2027-02-03T00:00:00Z'
  }
  expect((await execute(owner, approved, 'enable', true)).kind).toBe('hold')
  const held = await execute(owner, start, 'read')
  expect(held).toEqual({ kind: 'hold' })
  expect((await execute(owner, held, 'disable', true)).kind).toBe('hold')
  expect(env.writes).toHaveLength(1)
})
it('never repeats an uncertain recovery disable', async () => {
  const env = scenario('Team')
  const owner = env.open()
  env.control.reply = () => undefined
  const failed = await execute(owner, await prepare(owner), 'enable', true)
  expect(failed).toEqual({ kind: 'hold' })
  const recovery = await execute(owner, failed, 'read')
  expect(recovery).toEqual({ kind: 'hold', plan: 'Team', spent: 0 })
  expect((await execute(owner, recovery, 'disable')).kind).toBe('hold')
  expect(env.writes).toHaveLength(1)
  expect((await execute(owner, recovery, 'disable', true)).kind).toBe('hold')
  expect((await execute(env.open(), recovery, 'disable', true)).kind).toBe(
    'hold',
  )
  expect(await execute(env.open(), start, 'read')).toEqual({ kind: 'hold' })
  expect(env.writes).toHaveLength(2)
})
it('rejects a role change after consent was prepared', async () => {
  const env = scenario()
  const owner = env.open()
  const quote = await prepare(owner)
  env.change({ ...env.control.scope, role: 'member' })
  expect(await execute(owner, quote, 'enable', true)).toEqual({ kind: 'hold' })
  expect(env.writes).toEqual([])
})

it.for(['Standard', 'Team'] as const)(
  'holds $0 when storage fails and lets the verified owner disable after recovery',
  async (plan) => {
    const env = scenario(plan)
    const user = userEvent.setup()
    const owner = env.open()
    assert.exists(owner)
    render(C16Owner, {
      props: { owner },
      global: { plugins: [createBillingI18n()] },
    })
    const read = screen.getByRole('button', { name: 'Read settings' })
    await user.click(read)
    await user.click(
      await screen.findByRole('button', { name: 'Check preview' }),
    )
    await user.click(await screen.findByRole('checkbox'))
    await user.click(
      screen.getByRole('button', { name: 'Enable C16 · $21.73' }),
    )
    const disable = await screen.findByRole('button', {
      name: 'Disable reloads',
    })
    await user.click(screen.getByRole('checkbox'))
    const storage = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError')
    })
    try {
      await user.click(disable)
      expect(await screen.findByText(/Hold. Reconcile/)).toBeVisible()
      expect(read).toBeEnabled()
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(env.writes).toHaveLength(1)
    } finally {
      storage.mockRestore()
    }
    await user.click(read)
    const recovered = await screen.findByRole('button', {
      name: 'Disable reloads',
    })
    expect(recovered).toBeDisabled()
    await user.click(screen.getByRole('checkbox'))
    await user.click(recovered)
    expect(await screen.findByText(/Disabled settings read back/)).toBeVisible()
    expect(env.writes).toHaveLength(2)
    expect(env.settings.enabled).toBe(false)
  },
)

it('invalidates a binding when the owner proof cannot be read during a scope event', async () => {
  const env = scenario()
  const owner = env.open()
  const enabled = await execute(owner, await prepare(owner), 'enable', true)
  const storage = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
    throw new DOMException('Storage unavailable', 'SecurityError')
  })
  try {
    env.change(env.control.scope)
  } finally {
    storage.mockRestore()
  }
  expect(await execute(owner, enabled, 'disable', true)).toEqual({
    kind: 'hold',
  })
  expect(env.writes).toHaveLength(1)
  const recovered = env.open()
  const fresh = await execute(recovered, start, 'read')
  expect((await execute(recovered, fresh, 'disable', true)).kind).toBe(
    'disabled',
  )
})
