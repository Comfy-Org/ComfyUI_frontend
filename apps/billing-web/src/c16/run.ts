import type { AutoReloadSettings } from '@comfyorg/account-core/billing'
import {
  createAutoTopUpReader,
  previewAutoTopUp,
  saveAutoTopUp,
} from '@comfyorg/account-core/billing'

import type { Bound, Fixture } from './scope'
import { windowKey } from './scope'
import { exact, pristine, quoted, terms } from './terms'
const key = (plan: Fixture) => windowKey + plan

type Active = 'ready' | 'quoted' | 'enabled' | 'disabled' | 'hold'
type Reading = { kind: Active; plan: Fixture; spent: number }
export type State = Reading | { kind: 'hold' | 'start' | 'busy' }
export type Action = 'read' | 'preview' | 'enable' | 'disable'
const hold = { kind: 'hold' } as const

async function read(owner: Bound) {
  const rights = await owner.authorize()
  if (!rights) return
  const reader = createAutoTopUpReader(owner)
  try {
    const result = await reader.read({
      forceRefresh: true,
      signal: owner.signal,
    })
    if (result.status !== 'ok' || !owner.matches()) return
    return {
      settings: result.value.settings,
      ready:
        rights.autoTopUpEnabled === true &&
        rights.autoTopUpSetup?.state === 'ready' &&
        rights.planKind === 'self_serve' &&
        rights.hasParkedBillingOperation === false,
    }
  } finally {
    reader.dispose()
  }
}

function safeOther(plan: Fixture) {
  const other = localStorage.getItem(key(plan === 'Team' ? 'Standard' : 'Team'))
  return (
    other === null ||
    other === 'enabled' ||
    other === 'spent' ||
    other === 'disabled' ||
    other === 'disabled-spent'
  )
}

function store(slot: string, before: string | null, after: string) {
  if (localStorage.getItem(slot) !== before) return false
  localStorage.setItem(slot, after)
  return localStorage.getItem(slot) === after
}

function cycleMatches(plan: Fixture, actual: string | null, capture = false) {
  if (!actual) return false
  const slot = key(plan) + ':cycle'
  return (
    actual === localStorage.getItem(slot) ||
    (capture && store(slot, null, actual))
  )
}

type Snapshot = NonNullable<Awaited<ReturnType<typeof read>>>

function initial(plan: Fixture, snapshot: Snapshot): State {
  if (!snapshot.ready || !safeOther(plan) || !pristine(plan, snapshot.settings))
    return hold
  if (localStorage.getItem(key(plan) + ':cycle') !== null) return hold
  return { kind: 'ready', plan, spent: 0 }
}

function pendingEnable(plan: Fixture, settings: AutoReloadSettings): State {
  if (
    !exact(plan, settings, true) ||
    !cycleMatches(plan, settings.cycle_resets_at, true)
  )
    return hold
  return { kind: 'hold', plan, spent: settings.spent_this_cycle_cents }
}

function settledMarker(enabled: boolean, spent: number) {
  if (enabled) return spent === 2173 ? 'spent' : 'enabled'
  return spent === 2173 ? 'disabled-spent' : 'disabled'
}

function enabledState(
  plan: Fixture,
  settings: AutoReloadSettings,
  marker: string,
): State {
  if (marker !== 'enabled' && marker !== 'spent') return hold
  if (!exact(plan, settings, true)) return hold
  const spent = settings.spent_this_cycle_cents
  if (marker === 'spent' && spent !== 2173) return hold
  if (
    marker === 'enabled' &&
    spent === 2173 &&
    !store(key(plan), marker, 'spent')
  )
    return hold
  return { kind: 'enabled', plan, spent }
}

function classify(
  owner: Bound,
  snapshot: Snapshot,
  marker: string | null,
): State {
  const { plan } = owner
  const { settings } = snapshot
  if (marker === null) return initial(plan, snapshot)
  if (marker === 'enable-pending') return pendingEnable(plan, settings)
  if (!cycleMatches(plan, settings.cycle_resets_at)) return hold
  const spent = settings.spent_this_cycle_cents
  if (marker === settledMarker(false, spent) && exact(plan, settings, false))
    return { kind: 'disabled', plan, spent }
  return enabledState(plan, settings, marker)
}

function startWrite(
  owner: Bound,
  enabled: boolean,
  spent: number,
  recovery: boolean,
) {
  if (!owner.matches() || (enabled && !safeOther(owner.plan))) return
  const prior = recovery ? 'enable-pending' : settledMarker(true, spent)
  const pending = enabled ? 'enable-pending' : 'disable-pending'
  if (!store(key(owner.plan), enabled ? null : prior, pending)) return
  return pending
}

function validSave(
  plan: Fixture,
  settings: AutoReloadSettings,
  enabled: boolean,
  spent: number,
) {
  return (
    exact(plan, settings, enabled) &&
    cycleMatches(plan, settings.cycle_resets_at, enabled) &&
    (enabled || settings.spent_this_cycle_cents === spent)
  )
}

async function confirmWrite(
  owner: Bound,
  enabled: boolean,
  savedSpend: number,
  pending: string,
): Promise<State> {
  const { plan } = owner
  const back = await read(owner)
  if (
    !back ||
    !exact(plan, back.settings, enabled) ||
    !cycleMatches(plan, back.settings.cycle_resets_at)
  )
    return hold
  const spent = back.settings.spent_this_cycle_cents
  if (enabled ? spent < savedSpend : spent !== savedSpend) return hold
  if (
    !owner.matches() ||
    !store(key(plan), pending, settledMarker(enabled, spent))
  )
    return hold
  return { kind: enabled ? 'enabled' : 'disabled', plan, spent }
}

async function write(
  owner: Bound,
  enabled: boolean,
  spent: number,
  recovery = false,
): Promise<State> {
  const pending = startWrite(owner, enabled, spent, recovery)
  if (!pending) return hold
  const saved = await saveAutoTopUp(
    owner.transport,
    { enabled, ...terms[owner.plan] },
    { signal: owner.signal },
  )
  if (
    saved.status !== 'ok' ||
    !owner.matches() ||
    !validSave(owner.plan, saved.value, enabled, spent)
  )
    return hold
  return confirmWrite(
    owner,
    enabled,
    saved.value.spent_this_cycle_cents,
    pending,
  )
}

function allowed(before: State, action: Action, confirmed: boolean) {
  if (action === 'read') return before.kind !== 'busy'
  if (action === 'preview') return before.kind === 'ready'
  if (action === 'disable' && before.kind === 'hold')
    return confirmed && 'plan' in before
  return (
    confirmed && before.kind === (action === 'enable' ? 'quoted' : 'enabled')
  )
}

async function previewOrEnable(
  owner: Bound,
  state: Reading,
  action: 'preview' | 'enable',
): Promise<State> {
  const { plan, signal, transport } = owner
  if (state.kind !== 'ready') return hold
  const check = await previewAutoTopUp(transport, terms[plan], { signal })
  if (
    check.status !== 'ok' ||
    !owner.matches() ||
    !quoted(plan, check.value) ||
    localStorage.getItem(key(plan)) !== null ||
    !safeOther(plan)
  )
    return hold
  return action === 'preview'
    ? { ...state, kind: 'quoted' }
    : write(owner, true, 0)
}

function disable(owner: Bound, before: State, current: Reading) {
  if (before.kind !== current.kind) return hold
  if (current.kind !== 'enabled' && current.kind !== 'hold') return hold
  return write(owner, false, current.spent, current.kind === 'hold')
}

function unchanged(
  plan: Fixture,
  before: State,
  state: State,
): state is Reading {
  return (
    'plan' in before &&
    before.plan === plan &&
    'spent' in state &&
    before.spent === state.spent
  )
}

async function run(
  owner: Bound,
  before: State,
  action: Action,
): Promise<State> {
  const { plan } = owner
  const marker = localStorage.getItem(key(plan))
  const current = await read(owner)
  if (!current || localStorage.getItem(key(plan)) !== marker) return hold
  const state = classify(owner, current, marker)
  if (action === 'read') return state
  if (!unchanged(plan, before, state)) return hold
  if (action === 'disable') return disable(owner, before, state)
  return previewOrEnable(owner, state, action)
}

export async function execute(
  owner: Bound | undefined,
  before: State,
  action: Action,
  confirmed = false,
): Promise<State> {
  if (!owner || !owner.matches() || !allowed(before, action, confirmed))
    return hold
  try {
    return await navigator.locks.request(
      windowKey,
      { ifAvailable: true },
      (lock) => (lock ? run(owner, before, action) : hold),
    )
  } catch {
    return hold
  }
}
