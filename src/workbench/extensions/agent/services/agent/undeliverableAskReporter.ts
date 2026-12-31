import { reportError } from '@comfyorg/telemetry/reportError'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

type AgentAskData = Extract<AgentWsEvent, { type: 'agent_ask' }>['data']

export type UndeliverableAskReason =
  | 'no-live-turn'
  | 'settled-turn'
  | 'unknown-kind'
  | 'unrendered-kind'

export type TurnDepartureCause =
  | 'abort'
  | 'panel-teardown'
  | 'hydrate'
  | 'settled'
  | 'background-dropped'
  | 'thread-dropped'

export interface UndeliverableAskContext {
  departure?: { by: TurnDepartureCause; at: number }
  alreadyShown?: boolean
  hasActiveTurn?: boolean
  backgroundTurnCount?: number
  activeThreadId?: string | null
  activeTurnId?: string | null
}

const MAX_REPORTED_ASKS = 32

/** One bounded, identity-aware telemetry path shared by store and transport. */
export function createUndeliverableAskReporter() {
  const reportedAskIds = new Set<string>()
  const lostAsks = new Map<
    string,
    { reason: UndeliverableAskReason; lostAt: number }
  >()

  function rememberLost(askId: string, reason: UndeliverableAskReason): void {
    lostAsks.set(askId, { reason, lostAt: Date.now() })
    if (lostAsks.size <= MAX_REPORTED_ASKS) return
    const oldest = lostAsks.keys().next().value
    if (oldest !== undefined) lostAsks.delete(oldest)
  }

  return {
    report(
      data: AgentAskData,
      reason: UndeliverableAskReason,
      context: UndeliverableAskContext = {},
    ): void {
      if (reportedAskIds.has(data.ask_id)) return
      reportedAskIds.add(data.ask_id)
      if (data.kind === 'run_approval' && !context.alreadyShown)
        rememberLost(data.ask_id, reason)
      if (reportedAskIds.size > MAX_REPORTED_ASKS) {
        const oldest = reportedAskIds.values().next().value
        if (oldest !== undefined) reportedAskIds.delete(oldest)
      }
      const { departure } = context

      reportError(
        new Error(`agent approval ask could not be delivered (${reason})`),
        {
          surface: 'agent',
          errorType: 'failure_delivering_agent_approval_ask',
          level: 'warning',
          tags: {
            reason,
            ask_kind: data.kind,
            departed_by: departure?.by,
            has_active_turn: context.hasActiveTurn,
            background_turn_count: context.backgroundTurnCount,
          },
          context: {
            askId: data.ask_id,
            msSinceTurnDeparted: departure && Date.now() - departure.at,
            threadId: data.thread_id,
            messageId: data.message_id,
            activeThreadId: context.activeThreadId,
            activeTurnId: context.activeTurnId,
          },
        },
      )
    },
    /** Says whether an ask reported as lost still reached the user. */
    shown(askId: string): void {
      const lost = lostAsks.get(askId)
      if (lost === undefined) return
      lostAsks.delete(askId)
      reportError(new Error('lost agent approval ask was later shown'), {
        surface: 'agent',
        errorType: 'agent_undeliverable_approval_ask_shown',
        level: 'warning',
        tags: { reason: lost.reason },
        context: { askId, msSinceLost: Date.now() - lost.lostAt },
      })
    },
    reset(): void {
      reportedAskIds.clear()
    },
  }
}
