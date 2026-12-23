/** What the server offers when the parallel-run limit holds runs back. */
export type CapacityOffer =
  | { kind: 'upgrade'; planName: string; limit: number }
  | { kind: 'askOwner' }
  | { kind: 'contactSales' }
  | { kind: 'none' }

/** Whose limit it is: the plan, a shared workspace, or partner node calls. */
export type CapacityScope = 'plan' | 'workspace' | 'partner'

/** Parallel-run capacity as the server reports it, plus the live run counts. */
export interface RunCapacity {
  limit: number
  /** Runs that hold a slot; a workspace limit counts every member. */
  running: number
  waiting: number
  scope: CapacityScope
  offer: CapacityOffer
}

type CapacityNoteKind = 'upgrade' | 'askOwner' | 'contactSales' | 'partnerInfo'

type RunButtonHint = 'none' | 'addsRun' | 'willWait'

const METER_SEGMENT_LIMIT = 10

export function isAtCapacity({ running, limit }: RunCapacity): boolean {
  return running >= limit
}

/** Slots of a shared limit are "in use", as most may not be the reader's runs. */
export function capacityCountKey({ scope }: RunCapacity): string {
  return scope === 'workspace'
    ? 'queue.capacity.workspaceMeterLabel'
    : 'queue.capacity.meterLabel'
}

/** Waiting runs that the offered plan would start at once. */
export function runsStartedByUpgrade(capacity: RunCapacity): number {
  const { offer, limit, running, waiting } = capacity
  if (offer.kind !== 'upgrade') return 0
  const freedSlots = offer.limit - Math.max(running, limit)
  return Math.max(0, Math.min(waiting, freedSlots))
}

/** The note to show under a full limit, or null when nothing is held back. */
export function capacityNoteKind(
  capacity: RunCapacity,
): CapacityNoteKind | null {
  if (capacity.waiting === 0 || !isAtCapacity(capacity)) return null
  if (capacity.scope === 'partner') return 'partnerInfo'
  if (capacity.offer.kind === 'none') return null
  if (capacity.offer.kind === 'upgrade' && runsStartedByUpgrade(capacity) === 0)
    return null
  return capacity.offer.kind
}

export function runButtonHint(capacity: RunCapacity): RunButtonHint {
  if (capacity.running === 0) return 'none'
  return isAtCapacity(capacity) ? 'willWait' : 'addsRun'
}

/** Meter segments: one per slot up to the segment limit, else one bar. */
export function meterSegments({ running, limit }: RunCapacity): boolean[] {
  if (limit > METER_SEGMENT_LIMIT) return []
  return Array.from({ length: limit }, (_, slot) => slot < running)
}

export type WaitReason =
  | 'plan'
  | 'workspace'
  | 'partner'
  | 'provider'
  | 'machine'

const WAIT_REASON_KEY: Record<WaitReason, string> = {
  plan: 'queue.capacity.waitingPlan',
  workspace: 'queue.capacity.waitingWorkspace',
  partner: 'queue.capacity.waitingPartner',
  provider: 'queue.capacity.waitingProvider',
  machine: 'queue.capacity.waitingMachine',
}

export function waitReasonKey(reason: WaitReason): string {
  return WAIT_REASON_KEY[reason]
}
