import { describe, expect, it } from 'vitest'

import {
  resolveAgentPaywallPresentation,
  toAgentPaywallCta,
  toAgentPaywallReason,
} from './agentPaywallPresentation'

describe('resolveAgentPaywallPresentation', () => {
  it('carries the plan-required line for a Cloud owner who can top up but has no plan', () => {
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'cloud',
        role: 'owner',
        tier: 'FREE',
        canTopUp: true,
        canSubscribeSelfServe: true,
        planCreditLine: 'planRequiredFreeRuns',
      }),
    ).toEqual({
      kind: 'subscribed',
      showUpgrade: false,
      planCreditLine: 'planRequiredFreeRuns',
    })
  })

  it('drops the plan-required line when the owner cannot subscribe self-serve', () => {
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'cloud',
        role: 'owner',
        tier: 'FREE',
        canTopUp: true,
        canSubscribeSelfServe: false,
        planCreditLine: 'planRequiredSubscribe',
      }),
    ).toStrictEqual({ kind: 'subscribed', showUpgrade: false })
  })

  it('suppresses Upgrade for an ended plan whose tier still reads CREATOR', () => {
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'cloud',
        role: 'owner',
        tier: 'CREATOR',
        canTopUp: true,
        canSubscribeSelfServe: true,
        planCreditLine: 'planRequiredResubscribe',
      }),
    ).toStrictEqual({
      kind: 'subscribed',
      showUpgrade: false,
      planCreditLine: 'planRequiredResubscribe',
    })
  })

  it('omits the plan-required line on Local', () => {
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'local',
        role: 'owner',
        tier: null,
        canTopUp: true,
        canSubscribeSelfServe: true,
        planCreditLine: 'planRequiredSubscribe',
      }),
    ).toStrictEqual({ kind: 'local' })
  })

  it.for([
    {
      name: 'both self-serve actions',
      canTopUp: true,
      canSubscribeSelfServe: true,
      expected: { kind: 'subscribed', showUpgrade: true },
    },
    {
      name: 'top-up only',
      canTopUp: true,
      canSubscribeSelfServe: false,
      expected: { kind: 'subscribed', showUpgrade: false },
    },
    {
      name: 'subscription required',
      canTopUp: false,
      canSubscribeSelfServe: true,
      expected: { kind: 'subscriptionRequired' },
    },
    {
      name: 'sales-managed owner',
      canTopUp: false,
      canSubscribeSelfServe: false,
      expected: { kind: 'salesManaged' },
    },
  ])('maps the ready server pair for $name', (testCase) => {
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'cloud',
        role: 'owner',
        tier: 'STANDARD',
        canTopUp: testCase.canTopUp,
        canSubscribeSelfServe: testCase.canSubscribeSelfServe,
      }),
    ).toEqual(testCase.expected)
  })

  it.for([
    { tier: 'STANDARD' as const, showUpgrade: true },
    { tier: 'CREATOR' as const, showUpgrade: true },
    { tier: 'PRO' as const, showUpgrade: false },
    { tier: 'FOUNDERS_EDITION' as const, showUpgrade: false },
    { tier: 'TEAM' as const, showUpgrade: false },
    { tier: 'ENTERPRISE' as const, showUpgrade: false },
    { tier: null, showUpgrade: false },
  ])(
    'offers Upgrade plan only from a personal tier with a higher tier ($tier)',
    ({ tier, showUpgrade }) => {
      expect(
        resolveAgentPaywallPresentation({
          distribution: 'cloud',
          role: 'owner',
          tier,
          canTopUp: true,
          canSubscribeSelfServe: true,
        }),
      ).toEqual({ kind: 'subscribed', showUpgrade })
    },
  )

  // One cloud table for the member capability dimension, so a regression here
  // names the member policy only.
  it.for([
    {
      name: 'keeps a member without billing permissions actionless',
      canTopUp: false,
      expected: { kind: 'member' },
    },
    {
      name: 'respects a member top-up capability',
      canTopUp: true,
      expected: { kind: 'subscribed', showUpgrade: false },
    },
  ])('$name', ({ canTopUp, expected }) => {
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'cloud',
        role: 'member',
        tier: 'TEAM',
        canTopUp,
        canSubscribeSelfServe: false,
      }),
    ).toEqual(expected)
  })

  // The local override is its own policy: it short-circuits before role and
  // capability are read, so it must not be asserted through a member case.
  it('overrides every cloud policy on the local distribution', () => {
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'local',
        role: 'owner',
        tier: null,
        canTopUp: true,
        canSubscribeSelfServe: false,
      }),
    ).toEqual({ kind: 'local' })
    expect(
      resolveAgentPaywallPresentation({
        distribution: 'local',
        role: 'member',
        tier: 'TEAM',
        canTopUp: true,
        canSubscribeSelfServe: false,
      }),
    ).toEqual({ kind: 'local' })
  })
})

describe('toAgentPaywallReason', () => {
  it.for([
    {
      case: 'a subscriber offered an upgrade',
      presentation: { kind: 'subscribed', showUpgrade: true },
      expected: 'no_funds',
    },
    {
      case: 'a subscriber not offered an upgrade',
      presentation: { kind: 'subscribed', showUpgrade: false },
      expected: 'no_funds',
    },
    {
      case: 'a local install',
      presentation: { kind: 'local' },
      expected: 'no_funds',
    },
    {
      case: 'a required subscription',
      presentation: { kind: 'subscriptionRequired' },
      expected: 'subscription_inactive',
    },
    {
      case: 'a workspace member',
      presentation: { kind: 'member' },
      expected: 'member_cannot_pay',
    },
    {
      case: 'a sales-managed account',
      presentation: { kind: 'salesManaged' },
      expected: 'sales_managed',
    },
    {
      case: 'an unavailable presentation',
      presentation: { kind: 'unavailable' },
      expected: 'unknown',
    },
    {
      case: 'an unresolved presentation',
      presentation: { kind: 'unresolved' },
      expected: 'unknown',
    },
  ] as const)('reports $expected for $case', ({ presentation, expected }) => {
    expect(toAgentPaywallReason(presentation)).toBe(expected)
  })

  it('prefers subscription_inactive over no_funds when both apply', () => {
    expect(
      toAgentPaywallReason(
        resolveAgentPaywallPresentation({
          distribution: 'cloud',
          role: 'owner',
          tier: null,
          canTopUp: false,
          canSubscribeSelfServe: true,
        }),
      ),
    ).toBe('subscription_inactive')
  })
})

describe('toAgentPaywallCta', () => {
  it.for([
    { action: 'addCredits', expected: 'add_credits' },
    { action: 'subscribe', expected: 'subscribe' },
    { action: 'upgrade', expected: 'upgrade' },
  ] as const)('maps $action to $expected', ({ action, expected }) => {
    expect(toAgentPaywallCta(action)).toBe(expected)
  })
})
