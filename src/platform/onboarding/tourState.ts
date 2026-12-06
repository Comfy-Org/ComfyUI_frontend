import type { CoachStep, EntryPath } from './onboardingTours'

export const IDLE = { phase: 'idle' } as const

export type RunId = number & { readonly __brand: 'RunId' }

export type TourState =
  | typeof IDLE
  | { phase: 'resolving'; tour: EntryPath; run: RunId }
  | {
      phase: 'waiting'
      tour: EntryPath
      run: RunId
      steps: CoachStep[]
      fromIdx: number | null
    }
  | {
      phase: 'entering'
      tour: EntryPath
      run: RunId
      steps: CoachStep[]
      fromIdx: number | null
      toIdx: number
    }
  | {
      phase: 'showing'
      tour: EntryPath
      run: RunId
      steps: CoachStep[]
      idx: number
    }

type RunningState = Extract<
  TourState,
  { phase: 'waiting' | 'entering' | 'showing' }
>

export function isRunning(state: TourState): state is RunningState {
  return (
    state.phase === 'waiting' ||
    state.phase === 'entering' ||
    state.phase === 'showing'
  )
}

export function shownIdx(state: TourState): number | null {
  if (state.phase === 'showing') return state.idx
  if (state.phase === 'entering')
    return state.fromIdx === null ? null : state.toIdx
  if (state.phase === 'waiting') return state.fromIdx
  return null
}

export type TourEvent =
  | { type: 'requested'; tour: EntryPath; run: RunId }
  | { type: 'resolved'; run: RunId; steps: CoachStep[] }
  | { type: 'resolvedEmpty'; run: RunId }
  | { type: 'targetAwaited'; run: RunId; fromIdx: number | null }
  | { type: 'stepEntering'; run: RunId; toIdx: number }
  | { type: 'stepShown'; run: RunId; idx: number }
  | { type: 'ended'; run: RunId }

export function reduceTour(state: TourState, event: TourEvent): TourState {
  if (event.type === 'requested')
    return state.phase === 'idle'
      ? { phase: 'resolving', tour: event.tour, run: event.run }
      : state

  if (state.phase === 'idle' || state.run !== event.run) return state

  switch (event.type) {
    case 'resolved':
      return state.phase === 'resolving'
        ? {
            phase: 'entering',
            tour: state.tour,
            run: state.run,
            steps: event.steps,
            fromIdx: null,
            toIdx: 0
          }
        : state
    case 'resolvedEmpty':
      return state.phase === 'resolving' ? IDLE : state
    case 'targetAwaited':
      return isRunning(state)
        ? {
            phase: 'waiting',
            tour: state.tour,
            run: state.run,
            steps: state.steps,
            fromIdx: event.fromIdx
          }
        : state
    case 'stepEntering':
      return isRunning(state)
        ? {
            phase: 'entering',
            tour: state.tour,
            run: state.run,
            steps: state.steps,
            fromIdx: shownIdx(state),
            toIdx: event.toIdx
          }
        : state
    case 'stepShown':
      return state.phase === 'entering'
        ? {
            phase: 'showing',
            tour: state.tour,
            run: state.run,
            steps: state.steps,
            idx: event.idx
          }
        : state
    case 'ended':
      return IDLE
  }
}
