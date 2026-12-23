import type { AutoReloadSettings, AutoTopUpSetup } from '@comfyorg/ingest-types'

export type AutoTopUpCardState =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'loaded'; settings: AutoReloadSettings }

export interface AutoTopUpCardFacts {
  isLoading: boolean
  settings: AutoReloadSettings | null
}

export function deriveAutoTopUpCard(
  facts: AutoTopUpCardFacts,
): AutoTopUpCardState {
  if (facts.settings) return { kind: 'loaded', settings: facts.settings }
  return facts.isLoading ? { kind: 'loading' } : { kind: 'unavailable' }
}

export type AutoTopUpSection =
  | { kind: 'card' }
  | { kind: 'memberBlock' }
  | { kind: 'hidden' }

export interface AutoTopUpSectionFacts {
  autoTopUpEnabled: boolean
  canViewAutoTopUpCard: boolean
  canViewAutoTopUpMemberNotice: boolean
}

export function deriveAutoTopUpSection(
  facts: AutoTopUpSectionFacts,
): AutoTopUpSection {
  if (!facts.autoTopUpEnabled) return { kind: 'hidden' }
  if (facts.canViewAutoTopUpCard) return { kind: 'card' }
  return facts.canViewAutoTopUpMemberNotice
    ? { kind: 'memberBlock' }
    : { kind: 'hidden' }
}

export interface AutoTopUpSetupFacts {
  autoTopUpEnabled: boolean
  canManageAutoTopUp: boolean
  setup: AutoTopUpSetup | null
}

const PAUSED_PLAN_REASONS: ReadonlySet<AutoTopUpSetup['reason']> = new Set([
  'payment_past_due',
  'billing_paused',
])

export function isAutoTopUpNotAvailable(setup: AutoTopUpSetup | null): boolean {
  if (setup === null) return false
  if (setup.state === 'unavailable') return true
  return setup.state === 'frozen' && PAUSED_PLAN_REASONS.has(setup.reason)
}

export function canSetUpAutoTopUp(facts: AutoTopUpSetupFacts): boolean {
  if (!facts.autoTopUpEnabled || !facts.canManageAutoTopUp) return false
  return facts.setup !== null && !isAutoTopUpNotAvailable(facts.setup)
}

export type AutoTopUpOffView =
  | 'off'
  | 'noPaymentMethod'
  | 'noDefaultPaymentMethod'

export interface AutoTopUpOffViewFacts {
  setup: AutoTopUpSetup | null
  savedPaymentMethodCount: number | null
}

export function autoTopUpOffView(
  facts: AutoTopUpOffViewFacts,
): AutoTopUpOffView {
  const needsDefault =
    facts.setup?.state === 'frozen' &&
    facts.setup.reason === 'default_payment_method_missing'
  if (!needsDefault) return 'off'
  return facts.savedPaymentMethodCount === 0
    ? 'noPaymentMethod'
    : 'noDefaultPaymentMethod'
}
