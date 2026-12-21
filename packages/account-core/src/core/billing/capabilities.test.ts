import { assert, describe, expect, it, vi } from 'vitest'

import type { SessionSnapshot } from '#/core/session'
import type { AccountCredential } from '#/core/sessionContracts'

import {
  authenticated,
  credential,
  fakeTransport,
  httpOk,
} from './__fixtures__/billingTestFixtures'
import type { SessionFake } from './__fixtures__/billingTestFixtures'
import type { BillingSession, BillingTransport } from './billingContracts'
import { sessionBillingScopeSource } from './billingScope'
import {
  CAPABILITY_REVISION_HEADER,
  createCapabilitiesReader,
  readCapabilityRevision,
} from './capabilities'
import { createSessionBillingTransport } from './transport'

function fakeSession(initial: SessionSnapshot = authenticated(credential())) {
  let snapshot = initial
  const listeners = new Set<(next: SessionSnapshot) => void>()
  const fake: SessionFake = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    scopeSource: sessionBillingScopeSource(fake),
    /** Moves the host to a new snapshot and notifies subscribers. */
    moveTo(next: SessionSnapshot) {
      snapshot = next
      for (const listener of Array.from(listeners)) listener(snapshot)
    },
  }
}

const CAPABILITIES = {
  can_cancel: false,
  can_change_seats: false,
  can_downgrade_to_personal: false,
  can_invite_members: false,
  can_manage_members: false,
  can_delete_workspace: false,
  can_leave_workspace: false,
  can_manage_billing: false,
  can_manage_partner_node_access: false,
  can_view_pending_invites: false,
  can_view_team_usage: false,
  can_view_workspace_usage: false,
  can_view_unallocated_usage: false,
  can_reactivate: false,
  can_revert_scheduled_change: false,
  can_edit_workspace: false,
  can_manage_auto_top_up: false,
  can_view_auto_top_up: false,
  can_view_auto_top_up_member_notice: false,
  can_manage_subscription: false,
  can_open_plans: false,
  can_run_workflows: false,
  can_set_budgets: false,
  can_set_hard_caps: false,
  can_upgrade: false,
  can_subscribe_self_serve: false,
  can_top_up: true,
}

const ROLLOUT_DEFAULTS = {
  can_downgrade_to_personal: false,
  can_subscribe_self_serve: false,
  can_top_up: true,
}

function capabilitiesBody(overrides: Record<string, unknown> = {}) {
  return {
    capabilities: CAPABILITIES,
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    resolved_for: { user_id: 'uid-1', workspace_id: 'ws-1' },
    revision: 42,
    rollout_defaults_applied: ROLLOUT_DEFAULTS,
    ...overrides,
  }
}

describe('createCapabilitiesReader', () => {
  it.for([
    { wire: { auto_top_up_enabled: true }, expected: true },
    { wire: { auto_top_up_enabled: false }, expected: false },
    { wire: {}, expected: undefined },
  ])(
    'preserves auto top-up state $expected without deriving it',
    async ({ wire, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody(wire))])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      expect(result.status).toBe('ok')
      expect(reader.getSnapshot()?.autoTopUpEnabled).toBe(expected)
    },
  )

  it.for([
    { wire: { billing_web_checkout_ui: 'full_page' }, expected: 'full_page' },
    { wire: { billing_web_checkout_ui: 'embedded' }, expected: 'embedded' },
    { wire: { billing_web_checkout_ui: 'sideways' }, expected: undefined },
    { wire: {}, expected: undefined },
  ])(
    'serves the checkout UI variant $expected as received',
    async ({ wire, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody(wire))])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      expect(result.status).toBe('ok')
      expect(reader.getSnapshot()?.billingWebCheckoutUi).toBe(expected)
    },
  )

  it.for([
    { wire: { billing_web_topup_hosted_methods: true }, expected: true },
    { wire: { billing_web_topup_hosted_methods: false }, expected: false },
    { wire: { billing_web_topup_hosted_methods: 'true' }, expected: undefined },
    { wire: {}, expected: false },
  ])(
    'serves the hosted-method decision $expected as received',
    async ({ wire, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody(wire))])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      expect(await reader.read()).toMatchObject({ status: 'ok' })
      expect(reader.getSnapshot()?.billingWebTopupHostedMethods).toBe(expected)
    },
  )

  it('decodes the server answer and reports the resolved scope', async () => {
    const { scopeSource } = fakeSession()
    const { transport } = fakeTransport([httpOk(capabilitiesBody())])
    const reader = createCapabilitiesReader({ transport, scopeSource })

    const result = await reader.read()

    assert.isOk(result.status === 'ok')
    expect(result.value.capabilities.can_top_up).toBe(true)
    expect(result.value.revision).toBe(42)
    expect(result.value.scope).toEqual({
      userId: 'uid-1',
      workspaceId: 'ws-1',
      role: 'owner',
    })
    expect(result.value.rolloutDefaultsApplied.can_top_up).toBe(true)
  })

  it.for([
    { served: true, expected: true },
    { served: false, expected: false },
    { served: undefined, expected: undefined },
  ])(
    'keeps payment_recovery_available $served instead of dropping it',
    async ({ served, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody(
            served === undefined ? {} : { payment_recovery_available: served },
          ),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.paymentRecoveryAvailable).toBe(expected)
    },
  )

  it.for([
    { served: 'sales_managed', expected: 'sales_managed' },
    { served: 'self_serve', expected: 'self_serve' },
    { served: undefined, expected: undefined },
  ] as const)(
    'keeps plan_kind $served instead of dropping it',
    async ({ served, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody(served === undefined ? {} : { plan_kind: served }),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.planKind).toBe(expected)
    },
  )

  it.for([
    {
      served: {
        billing_notice_audience: 'team',
        ending_notice_starts_at: '2026-11-12T00:00:00Z',
      },
      expected: {
        billingNoticeAudience: 'team',
        endingNoticeStartsAt: '2026-11-12T00:00:00Z',
      },
    },
    {
      served: {
        billing_notice_audience: 'enterprise',
        ending_notice_starts_at: '2026-11-12T00:00:00Z',
      },
      expected: {
        billingNoticeAudience: undefined,
        endingNoticeStartsAt: '2026-11-12T00:00:00Z',
      },
    },
    {
      served: {},
      expected: {
        billingNoticeAudience: undefined,
        endingNoticeStartsAt: undefined,
      },
    },
  ] as const)(
    'keeps the served billing notice facts $served instead of dropping them',
    async ({ served, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody(served))])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value).toMatchObject(expected)
    },
  )

  it.for([
    {
      served: { state: 'frozen', reason: 'payment_past_due' },
      expected: { state: 'frozen', reason: 'payment_past_due' },
    },
    { served: { state: 'ready' }, expected: { state: 'ready' } },
    { served: undefined, expected: undefined },
  ] as const)(
    'keeps auto_top_up_setup $served.state instead of dropping it',
    async ({ served, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody(
            served === undefined ? {} : { auto_top_up_setup: served },
          ),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.autoTopUpSetup).toEqual(expected)
    },
  )

  it.for([
    {
      case: 'a served view',
      served: {
        status: 'paused_by_budget',
        threshold_credits: 1000,
        target_credits: 6275,
        cycle_resets_at: '2026-11-28T00:00:00Z',
        monthly_budget_is_default: true,
      },
    },
    {
      case: 'a view turned off by declines',
      served: {
        status: 'failed',
        threshold_credits: null,
        target_credits: null,
        cycle_resets_at: null,
        monthly_budget_is_default: false,
        disabled_reason: 'consecutive_declines',
      },
    },
    { case: 'an omitted view', served: undefined },
  ] as const)(
    'keeps auto_top_up_member_view for $case with credits as numbers',
    async ({ served }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody(
            served === undefined ? {} : { auto_top_up_member_view: served },
          ),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.autoTopUpMemberView).toEqual(served)
    },
  )

  it.for([
    {
      case: 'an unknown status',
      served: { status: 'snoozed', monthly_budget_is_default: false },
    },
    {
      case: 'fractional credits',
      served: {
        status: 'on',
        threshold_credits: 1.5,
        target_credits: 6000,
        cycle_resets_at: null,
        monthly_budget_is_default: false,
      },
    },
  ])(
    'drops a malformed auto_top_up_member_view for $case and keeps the read',
    async ({ served }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(capabilitiesBody({ auto_top_up_member_view: served })),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.autoTopUpMemberView).toBeUndefined()
    },
  )

  it.for([
    { served: true, expected: true },
    { served: false, expected: false },
    { served: undefined, expected: undefined },
  ])(
    'keeps has_parked_billing_operation $served instead of dropping it',
    async ({ served, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody(
            served === undefined
              ? {}
              : { has_parked_billing_operation: served },
          ),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.hasParkedBillingOperation).toBe(expected)
    },
  )

  it.for([
    { served: true, expected: true },
    { served: false, expected: false },
    { served: undefined, expected: undefined },
  ])(
    'keeps has_resumable_held_jobs $served instead of dropping it',
    async ({ served, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody(
            served === undefined ? {} : { has_resumable_held_jobs: served },
          ),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.hasResumableHeldJobs).toBe(expected)
    },
  )

  it.for([
    { served: true, expected: true },
    { served: false, expected: false },
    { served: undefined, expected: undefined },
  ])(
    'keeps cancel_takes_effect_immediately $served instead of dropping it',
    async ({ served, expected }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody(
            served === undefined
              ? {}
              : { cancel_takes_effect_immediately: served },
          ),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.cancelTakesEffectImmediately).toBe(expected)
    },
  )

  it.for([true, false])(
    'preserves can_manage_members=%s from the server',
    async (allowed) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            capabilities: { ...CAPABILITIES, can_manage_members: allowed },
          }),
        ),
      ])
      const result = await createCapabilitiesReader({
        transport,
        scopeSource,
      }).read()

      assert.isOk(result.status === 'ok')
      expect(result.value.capabilities.can_manage_members).toBe(allowed)
    },
  )

  it('rejects capabilities missing member management permission', async () => {
    const legacyCapabilities: Record<string, unknown> = { ...CAPABILITIES }
    delete legacyCapabilities.can_manage_members
    const { scopeSource } = fakeSession()
    const { transport } = fakeTransport([
      httpOk(capabilitiesBody({ capabilities: legacyCapabilities })),
    ])
    const result = await createCapabilitiesReader({
      transport,
      scopeSource,
    }).read()

    expect(result).toEqual({
      status: 'error',
      code: 'MALFORMED_RESPONSE',
      httpStatus: 200,
    })
  })

  it.for([null, 'true', 1, {}])(
    'rejects invalid member management permission %j',
    async (invalid) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            capabilities: { ...CAPABILITIES, can_manage_members: invalid },
          }),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      expect(await reader.read()).toEqual({
        status: 'error',
        code: 'MALFORMED_RESPONSE',
        httpStatus: 200,
      })
      expect(reader.getSnapshot()).toBeUndefined()
    },
  )

  it('asks the capabilities route with production\u2019s 10s budget', async () => {
    const { scopeSource } = fakeSession()
    const { transport, calls } = fakeTransport([httpOk(capabilitiesBody())])

    await createCapabilitiesReader({ transport, scopeSource }).read()

    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('GET')
    expect(calls[0].route).toBe('/billing/capabilities')
    expect(calls[0].timeoutMs).toBe(10_000)
  })

  describe('deduplication', () => {
    it('does not join a read belonging to another scope', async () => {
      const host = fakeSession()
      const { transport } = fakeTransport([
        httpOk(capabilitiesBody()),
        httpOk(
          capabilitiesBody({
            resolved_for: { user_id: 'uid-1', workspace_id: 'ws-2' },
          }),
        ),
      ])
      const reader = createCapabilitiesReader({
        transport,
        scopeSource: host.scopeSource,
      })

      const first = reader.read()
      host.moveTo(
        authenticated(
          credential({ workspace: { id: 'ws-2', name: 'Team', type: 'team' } }),
        ),
      )
      const second = reader.read()
      await Promise.all([first, second])

      expect(transport).toHaveBeenCalledTimes(2)
    })

    it('serves a fresh cached snapshot without asking again', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody())])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      await reader.read()
      await reader.read()

      expect(transport).toHaveBeenCalledTimes(1)
    })

    it('refetches when the caller forces a refresh', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody())])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      await reader.read()
      await reader.read({ forceRefresh: true })

      expect(transport).toHaveBeenCalledTimes(2)
    })
  })

  describe('freshness', () => {
    it('refetches once the server-declared lifetime has passed', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            expires_at: new Date(Date.now() + 30_000).toISOString(),
          }),
        ),
      ])
      let clock = Date.now()
      const reader = createCapabilitiesReader({
        transport,
        scopeSource,
        now: () => clock,
      })

      await reader.read()
      clock += 31_000
      await reader.read()

      expect(transport).toHaveBeenCalledTimes(2)
    })

    it('falls back to a fixed lifetime when the clock disagrees with the server', async () => {
      const { scopeSource } = fakeSession()
      // Already expired on arrival: the client and server clocks disagree, so
      // expires_at cannot pace anything and the fixed interval is used.
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            expires_at: new Date(Date.now() - 60_000).toISOString(),
          }),
        ),
      ])
      const clock = Date.now()
      const reader = createCapabilitiesReader({
        transport,
        scopeSource,
        now: () => clock,
      })

      const first = await reader.read()
      expect(first.status).toBe('ok')
      if (first.status !== 'ok') return
      expect(first.value.freshUntil).toBe(clock + 60_000)

      await reader.read()
      expect(transport).toHaveBeenCalledTimes(1)
    })

    it('treats an unparseable expiry as the fixed lifetime rather than failing', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(capabilitiesBody({ expires_at: 'not-a-timestamp' })),
      ])
      const clock = Date.now()
      const reader = createCapabilitiesReader({
        transport,
        scopeSource,
        now: () => clock,
      })

      const result = await reader.read()

      assert.isOk(result.status === 'ok')
      expect(result.value.freshUntil).toBe(clock + 60_000)
    })
  })

  describe('scope safety', () => {
    it('drops owner capabilities when the role changes in place', async () => {
      const host = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody())])
      const reader = createCapabilitiesReader({
        transport,
        scopeSource: host.scopeSource,
      })

      await reader.read()
      host.moveTo(authenticated(credential({ role: 'member' })))

      expect(reader.getSnapshot()).toBeUndefined()
      const result = await reader.read()
      assert.isOk(result.status === 'ok')
      expect(result.value.scope.role).toBe('member')
      expect(transport).toHaveBeenCalledTimes(2)
    })

    it('refuses an answer the server resolved for another workspace', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            resolved_for: { user_id: 'uid-1', workspace_id: 'ws-other' },
            billing_web_topup_hosted_methods: true,
          }),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      expect(result).toEqual({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 200,
      })
      expect(reader.getSnapshot()).toBeUndefined()
    })

    it('accepts the server\u2019s own user id for a caller the scope knows by its sign-in uid', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            resolved_for: { user_id: 'canonical-user-1', workspace_id: 'ws-1' },
          }),
        ),
      ])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const result = await reader.read()

      expect(result).toMatchObject({
        status: 'ok',
        value: {
          capabilities: CAPABILITIES,
          scope: { userId: 'uid-1', workspaceId: 'ws-1', role: 'owner' },
        },
      })
      expect(reader.getSnapshot()?.scope.userId).toBe('uid-1')
    })
  })

  describe('failures', () => {
    it('passes a transport failure through without inventing a status', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        { status: 'error', code: 'REQUEST_FAILED' },
      ])

      const result = await createCapabilitiesReader({
        transport,
        scopeSource,
      }).read()

      expect(result).toEqual({ status: 'error', code: 'REQUEST_FAILED' })
    })
  })

  describe('denial reasons', () => {
    it('decodes a reason the server named', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            denied_reasons: { can_subscribe_self_serve: 'not_workspace_owner' },
          }),
        ),
      ])

      const result = await createCapabilitiesReader({
        transport,
        scopeSource,
      }).read()

      assert.isOk(result.status === 'ok')
      expect(result.value.denials['can_subscribe_self_serve']).toBe(
        'not_workspace_owner',
      )
    })

    it('falls back to the generic reason for a value it does not recognize', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk(
          capabilitiesBody({
            denied_reasons: {
              can_subscribe_self_serve: 'a_branch_this_client_predates',
            },
          }),
        ),
      ])

      const result = await createCapabilitiesReader({
        transport,
        scopeSource,
      }).read()

      assert.isOk(result.status === 'ok')
      expect(result.value.denials['can_subscribe_self_serve']).toBe(
        'unspecified',
      )
    })

    it.for([
      { reason: 'something_new', decoded: 'unspecified' },
      { reason: 'reason_from_a_newer_server', decoded: 'unspecified' },
      { reason: 'topup_purchases_paused', decoded: 'topup_purchases_paused' },
    ])(
      'keeps the capability set usable and decodes can_top_up reason $reason as $decoded',
      async ({ reason, decoded }) => {
        const { scopeSource } = fakeSession()
        const { transport } = fakeTransport([
          httpOk(
            capabilitiesBody({
              denied_reasons: { can_top_up: reason },
            }),
          ),
        ])

        const result = await createCapabilitiesReader({
          transport,
          scopeSource,
        }).read()

        assert.isOk(result.status === 'ok')
        expect(result.value.capabilities.can_top_up).toBe(true)
        expect(result.value.denials.can_top_up).toBe(decoded)
      },
    )

    it('reads an absent denials object as no reasons, not as a granted capability', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody())])

      const result = await createCapabilitiesReader({
        transport,
        scopeSource,
      }).read()

      assert.isOk(result.status === 'ok')
      expect(result.value.denials).toEqual({})
      expect(result.value.capabilities.can_subscribe_self_serve).toBe(false)
    })
  })

  describe('revision invalidation', () => {
    it('refetches after a mutation reports a different revision', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody())])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      await reader.read()
      reader.invalidate(43)
      await reader.read()

      expect(transport).toHaveBeenCalledTimes(2)
    })

    it('ignores a revision the cached snapshot already carries', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody())])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      await reader.read()
      // The read echoes its own revision on the response header. Treating that
      // as an invalidation would mark the read stale and refetch forever.
      reader.invalidate(42)
      await reader.read()

      expect(transport).toHaveBeenCalledTimes(1)
    })

    it('refetches after an unqualified invalidation', async () => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([httpOk(capabilitiesBody())])
      const reader = createCapabilitiesReader({ transport, scopeSource })

      await reader.read()
      reader.invalidate()
      await reader.read()

      expect(transport).toHaveBeenCalledTimes(2)
    })

    it('answers a read that follows an invalidation from a new request', async () => {
      const { scopeSource } = fakeSession()
      const answers = [capabilitiesBody(), capabilitiesBody({ revision: 43 })]
      const releases: Array<() => void> = []
      const transport: BillingTransport = vi.fn(async () => {
        const answer = answers[releases.length]
        await new Promise<void>((resolve) => releases.push(resolve))
        return httpOk(answer)
      })
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const older = reader.read()
      reader.invalidate(43)
      const after = reader.read()
      expect(releases).toHaveLength(2)
      releases[0]()
      releases[1]()

      expect(await after).toMatchObject({
        status: 'ok',
        value: { revision: 43 },
      })
      expect(await older).toMatchObject({
        status: 'ok',
        value: { revision: 42, freshUntil: 0 },
      })
      expect(reader.getSnapshot()?.revision).toBe(43)
    })

    it('marks a read that a forced refresh replaced as stale when an invalidation follows', async () => {
      const { scopeSource } = fakeSession()
      const answers = [
        capabilitiesBody(),
        capabilitiesBody(),
        capabilitiesBody({ revision: 43 }),
      ]
      const releases: Array<() => void> = []
      const transport: BillingTransport = vi.fn(async () => {
        const answer = answers[releases.length]
        await new Promise<void>((resolve) => releases.push(resolve))
        return httpOk(answer)
      })
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const older = reader.read()
      const forced = reader.read({ forceRefresh: true })
      reader.invalidate(43)
      const after = reader.read()
      expect(releases).toHaveLength(3)
      releases[0]()
      releases[1]()
      releases[2]()

      expect(await older).toMatchObject({
        status: 'ok',
        value: { revision: 42, freshUntil: 0 },
      })
      expect(await forced).toMatchObject({
        status: 'ok',
        value: { revision: 42, freshUntil: 0 },
      })
      expect(await after).toMatchObject({
        status: 'ok',
        value: { revision: 43 },
      })
      expect(reader.getSnapshot()?.revision).toBe(43)
    })

    it('publishes a read invalidated in flight as already stale', async () => {
      const { scopeSource } = fakeSession()
      let release = () => {}
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      let calls = 0
      const transport: BillingTransport = vi.fn(async () => {
        calls++
        if (calls === 1) await gate
        return httpOk(capabilitiesBody())
      })
      const reader = createCapabilitiesReader({ transport, scopeSource })

      const pending = reader.read()
      // A mutation committed while the read was in flight. The revision the
      // read returns cannot prove it saw that mutation, so its answer is
      // published but must not satisfy the next reader.
      reader.invalidate(99)
      release()
      await pending

      expect(reader.getSnapshot()?.freshUntil).toBe(0)
      await reader.read()
      expect(transport).toHaveBeenCalledTimes(2)
    })
  })
})

/**
 * The reader is built on the real transport here rather than a fake, because
 * the one guarantee these cases are about — a read re-mints once on a 401 and
 * retries once, never more — lives in the transport. A fake would assert the
 * fake.
 */
describe('createCapabilitiesReader over the session transport', () => {
  function sessionFor(credentials: AccountCredential[]) {
    const snapshot = authenticated(credentials[0])
    let index = 0
    const next = async () => ({
      status: 'ok' as const,
      session: credentials[Math.min(index++, credentials.length - 1)],
    })
    const fake: BillingSession = {
      ensureFresh: vi.fn(next),
      remint: vi.fn(next),
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
    }
    return { session: fake, remint: fake.remint }
  }

  function jsonResponse(status: number, body: unknown) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  function readerOver(responses: Response[]) {
    const { session, remint } = sessionFor([
      credential({ token: 'stale-jwt' }),
      credential({ token: 'fresh-jwt' }),
    ])
    let index = 0
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      responses[Math.min(index++, responses.length - 1)].clone(),
    )
    const transport = createSessionBillingTransport({
      session,
      resolveUrl: (route) => `https://cloud.test/api${route}`,
      fetchImpl,
    })
    return {
      reader: createCapabilitiesReader({
        transport,
        scopeSource: sessionBillingScopeSource(session),
      }),
      fetchImpl,
      remint,
    }
  }

  it('re-mints once and retries when the first attempt is refused', async () => {
    const { reader, fetchImpl, remint } = readerOver([
      jsonResponse(401, { message: 'expired' }),
      jsonResponse(200, capabilitiesBody()),
    ])

    const result = await reader.read()

    expect(result.status).toBe('ok')
    expect(remint).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const retried = fetchImpl.mock.calls[1][1] as RequestInit
    expect((retried.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer fresh-jwt',
    )
  })

  it('surfaces a refusal that survives the retry, without retrying again', async () => {
    const { reader, fetchImpl, remint } = readerOver([jsonResponse(401, {})])

    const result = await reader.read()

    expect(result).toEqual({
      status: 'error',
      code: 'ACCESS_DENIED',
      httpStatus: 401,
    })
    expect(remint).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(reader.getSnapshot()).toBeUndefined()
  })
})

describe('readCapabilityRevision', () => {
  it('reads the revision a response reports', () => {
    expect(
      readCapabilityRevision((name) =>
        name === CAPABILITY_REVISION_HEADER ? '17' : null,
      ),
    ).toBe(17)
  })

  it.for([
    ['an absent header', null],
    ['a non-numeric value', 'latest'],
    ['a zero revision', '0'],
    ['a negative revision', '-1'],
    ['a fractional revision', '1.5'],
    ['a value beyond the safe integer range', '9007199254740993'],
  ] as const)('reports nothing for %s', ([, value]) => {
    expect(readCapabilityRevision(() => value)).toBeUndefined()
  })
})
