import { describe, expect, it } from 'vitest'

import { WORKFLOW_STATUS_I18N_KEYS } from '@/stores/executionStore'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

import type {
  HistoryTabStatusInput,
  HistoryWorkflowMeta,
} from './chatHistoryGroups'
import {
  buildHistoryGroups,
  formatCompactRelativeTime,
  RECENT_HISTORY_LIMIT,
  resolveHistoryStatuses,
  UNASSIGNED_WORKFLOW_GROUP_KEY,
} from './chatHistoryGroups'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = new Date(2026, 2, 15, 12, 0, 0).getTime()

function session(
  id: string,
  updatedAt: number,
  workflowId?: string,
): ChatSession {
  return {
    id,
    title: id,
    updatedAt,
    titleSource: 'server',
    workflowId,
  }
}

function idleTabSignals(
  overrides: Partial<HistoryTabStatusInput> = {},
): HistoryTabStatusInput {
  return {
    awaitingApproval: false,
    agentWorking: false,
    agentReplied: false,
    editWaiting: false,
    ...overrides,
  }
}

describe('buildHistoryGroups', () => {
  it('returns empty sections when there are no sessions', () => {
    const groups = buildHistoryGroups({
      sessions: [],
      activeSessionId: null,
      currentWorkflowId: null,
      workflowsById: new Map(),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(groups).toEqual({ recent: [], workflows: [] })
  })

  it('pins the current chat first in Recent and caps Recent at 5', () => {
    const sessions = [
      session('s1', NOW - 1 * MINUTE, 'wf-a'),
      session('s2', NOW - 2 * MINUTE, 'wf-a'),
      session('s3', NOW - 3 * MINUTE, 'wf-b'),
      session('s4', NOW - 4 * MINUTE, 'wf-b'),
      session('s5', NOW - 5 * MINUTE, 'wf-c'),
      session('s6', NOW - 6 * MINUTE, 'wf-c'),
      session('active-old', NOW - 10 * DAY, 'wf-a'),
    ]
    const groups = buildHistoryGroups({
      sessions,
      activeSessionId: 'active-old',
      currentWorkflowId: 'wf-a',
      workflowsById: new Map<string, HistoryWorkflowMeta>([
        ['wf-a', { name: 'Alpha', isOpen: true }],
        ['wf-b', { name: 'Beta', isOpen: true }],
        ['wf-c', { name: 'Gamma', isOpen: false }],
      ]),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(RECENT_HISTORY_LIMIT).toBe(5)
    expect(groups.recent.map((item) => item.session.id)).toEqual([
      'active-old',
      's1',
      's2',
      's3',
      's4',
    ])
    expect(groups.recent[0]?.isCurrent).toBe(true)
    expect(groups.recent.slice(1).every((item) => !item.isCurrent)).toBe(true)
    expect(groups.recent.map((item) => item.workflowName)).toEqual([
      'Alpha',
      'Alpha',
      'Alpha',
      'Beta',
      'Beta',
    ])
  })

  it('takes the 5 most recent sessions when no chat is active', () => {
    const sessions = Array.from({ length: 7 }, (_, index) =>
      session(`s-${index + 1}`, NOW - index * MINUTE, 'wf-a'),
    )
    const groups = buildHistoryGroups({
      sessions,
      activeSessionId: null,
      currentWorkflowId: null,
      workflowsById: new Map([['wf-a', { name: 'Alpha', isOpen: true }]]),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(groups.recent.map((item) => item.session.id)).toEqual([
      's-1',
      's-2',
      's-3',
      's-4',
      's-5',
    ])
  })

  it('orders workflow groups with current first, then open by recency, then closed by recency', () => {
    const sessions = [
      session('closed-newest', NOW - 1 * MINUTE, 'wf-closed-new'),
      session('open-older-latest', NOW - 30 * MINUTE, 'wf-open-older'),
      session('open-newer-latest', NOW - 10 * MINUTE, 'wf-open-newer'),
      session('current-old', NOW - 3 * DAY, 'wf-current'),
      session('current-mid', NOW - 2 * DAY, 'wf-current'),
      session('closed-oldest', NOW - 5 * DAY, 'wf-closed-old'),
    ]
    const groups = buildHistoryGroups({
      sessions,
      activeSessionId: 'current-mid',
      currentWorkflowId: 'wf-current',
      workflowsById: new Map<string, HistoryWorkflowMeta>([
        ['wf-current', { name: 'Current flow', isOpen: true }],
        ['wf-open-newer', { name: 'Open newer', isOpen: true }],
        ['wf-open-older', { name: 'Open older', isOpen: true }],
        ['wf-closed-new', { name: 'Closed newer', isOpen: false }],
        ['wf-closed-old', { name: 'Closed older', isOpen: false }],
      ]),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(
      groups.workflows.map((group) => ({
        key: group.key,
        name: group.workflowName,
        isCurrent: group.isCurrent,
        isOpen: group.isOpen,
        ids: group.items.map((item) => item.session.id),
      })),
    ).toEqual([
      {
        key: 'wf-current',
        name: 'Current flow',
        isCurrent: true,
        isOpen: true,
        ids: ['current-mid', 'current-old'],
      },
      {
        key: 'wf-open-newer',
        name: 'Open newer',
        isCurrent: false,
        isOpen: true,
        ids: ['open-newer-latest'],
      },
      {
        key: 'wf-open-older',
        name: 'Open older',
        isCurrent: false,
        isOpen: true,
        ids: ['open-older-latest'],
      },
      {
        key: 'wf-closed-new',
        name: 'Closed newer',
        isCurrent: false,
        isOpen: false,
        ids: ['closed-newest'],
      },
      {
        key: 'wf-closed-old',
        name: 'Closed older',
        isCurrent: false,
        isOpen: false,
        ids: ['closed-oldest'],
      },
    ])
  })

  it('keeps closed unsaved tabs separate from unbound chats and groups unbound chats together', () => {
    const sessions = [
      session('named-draft-chat', NOW - 1 * MINUTE, 'wf-draft-named'),
      session('unnamed-draft-chat', NOW - 2 * MINUTE, 'wf-draft-unnamed'),
      session('unbound-chat-1', NOW - 3 * MINUTE),
      session('unbound-chat-2', NOW - 4 * MINUTE),
    ]
    const groups = buildHistoryGroups({
      sessions,
      activeSessionId: null,
      currentWorkflowId: null,
      workflowsById: new Map<string, HistoryWorkflowMeta>([
        ['wf-draft-named', { name: 'Lighting study', isOpen: false }],
      ]),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(groups.workflows).toEqual([
      expect.objectContaining({
        key: 'wf-draft-named',
        workflowId: 'wf-draft-named',
        workflowName: 'Lighting study',
        isOpen: false,
        isCurrent: false,
      }),
      expect.objectContaining({
        key: 'wf-draft-unnamed',
        workflowId: 'wf-draft-unnamed',
        workflowName: 'Untitled workflow',
        isOpen: false,
        isCurrent: false,
      }),
      expect.objectContaining({
        key: UNASSIGNED_WORKFLOW_GROUP_KEY,
        workflowId: undefined,
        workflowName: 'Untitled workflow (2)',
        isOpen: false,
        isCurrent: false,
      }),
    ])
    expect(groups.workflows[1]?.items.map((item) => item.session.id)).toEqual([
      'unnamed-draft-chat',
    ])
    expect(groups.workflows[2]?.items.map((item) => item.session.id)).toEqual([
      'unbound-chat-1',
      'unbound-chat-2',
    ])
    expect(groups.recent.map((item) => item.workflowName)).toEqual([
      'Lighting study',
      'Untitled workflow',
      'Untitled workflow (2)',
      'Untitled workflow (2)',
    ])
  })

  it('keeps two nameless closed unsaved workflows in separate groups with distinguishable labels', () => {
    const sessions = [
      session('draft-a-new', NOW - 1 * MINUTE, 'wf-draft-a'),
      session('draft-b-only', NOW - 2 * MINUTE, 'wf-draft-b'),
      session('draft-a-old', NOW - 3 * MINUTE, 'wf-draft-a'),
    ]
    const groups = buildHistoryGroups({
      sessions,
      activeSessionId: null,
      currentWorkflowId: null,
      workflowsById: new Map(),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(
      groups.workflows.map((group) => ({
        key: group.key,
        workflowId: group.workflowId,
        workflowName: group.workflowName,
        isOpen: group.isOpen,
        ids: group.items.map((item) => item.session.id),
      })),
    ).toEqual([
      {
        key: 'wf-draft-a',
        workflowId: 'wf-draft-a',
        workflowName: 'Untitled workflow',
        isOpen: false,
        ids: ['draft-a-new', 'draft-a-old'],
      },
      {
        key: 'wf-draft-b',
        workflowId: 'wf-draft-b',
        workflowName: 'Untitled workflow (2)',
        isOpen: false,
        ids: ['draft-b-only'],
      },
    ])
    expect(
      groups.recent.map((item) => ({
        id: item.session.id,
        workflowName: item.workflowName,
      })),
    ).toEqual([
      { id: 'draft-a-new', workflowName: 'Untitled workflow' },
      { id: 'draft-b-only', workflowName: 'Untitled workflow (2)' },
      { id: 'draft-a-old', workflowName: 'Untitled workflow' },
    ])
  })

  it('skips already-claimed labels when disambiguating duplicate workflow names', () => {
    const sessions = [
      session('s1', NOW - 1 * MINUTE, 'wf-draft-1'),
      session('s2', NOW - 2 * MINUTE, 'wf-named'),
      session('s3', NOW - 3 * MINUTE, 'wf-draft-2'),
    ]
    const groups = buildHistoryGroups({
      sessions,
      activeSessionId: null,
      currentWorkflowId: null,
      workflowsById: new Map<string, HistoryWorkflowMeta>([
        ['wf-named', { name: 'Untitled workflow (2)', isOpen: false }],
      ]),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(groups.workflows.map((group) => group.workflowName)).toEqual([
      'Untitled workflow',
      'Untitled workflow (2)',
      'Untitled workflow (3)',
    ])
  })

  it('uses a custom duplicate workflow name formatter when provided', () => {
    const groups = buildHistoryGroups({
      sessions: [
        session('s1', NOW - 1 * MINUTE, 'wf-draft-1'),
        session('s2', NOW - 2 * MINUTE, 'wf-draft-2'),
      ],
      activeSessionId: null,
      currentWorkflowId: null,
      workflowsById: new Map(),
      fallbackWorkflowName: 'Workflow sans titre',
      formatDuplicateWorkflowName: (name, index) => `${name} #${index}`,
    })

    expect(groups.workflows.map((group) => group.workflowName)).toEqual([
      'Workflow sans titre',
      'Workflow sans titre #2',
    ])
  })

  it('never marks a closed workflow as current even if its id matches currentWorkflowId', () => {
    const groups = buildHistoryGroups({
      sessions: [session('s1', NOW, 'wf-closed')],
      activeSessionId: null,
      currentWorkflowId: 'wf-closed',
      workflowsById: new Map([
        ['wf-closed', { name: 'Closed', isOpen: false }],
      ]),
      fallbackWorkflowName: 'Untitled workflow',
    })

    expect(groups.workflows[0]).toMatchObject({
      isOpen: false,
      isCurrent: false,
    })
  })
})

describe('resolveHistoryStatuses', () => {
  it.for([
    [
      'waiting for approval',
      idleTabSignals({ awaitingApproval: true }),
      'waiting',
      'g.agentNeedsApproval',
    ],
    [
      'waiting for edit',
      idleTabSignals({ editWaiting: true }),
      'waiting',
      'g.agentEditNotSent',
    ],
    [
      'failed run',
      idleTabSignals({ workflowStatus: 'failed' }),
      'failed',
      WORKFLOW_STATUS_I18N_KEYS.failed,
    ],
    [
      'agent working',
      idleTabSignals({ agentWorking: true }),
      'busy',
      'g.agentWorking',
    ],
    [
      'workflow running',
      idleTabSignals({ workflowStatus: 'running' }),
      'busy',
      WORKFLOW_STATUS_I18N_KEYS.running,
    ],
    [
      'agent replied unseen',
      idleTabSignals({ agentReplied: true }),
      'unseen',
      'g.agentFinishedUnseen',
    ],
  ] as const)(
    'maps %s to matching tab status on the workflow owner chat only',
    ([, signals, expectedKind, expectedLabelKey]) => {
      const statuses = resolveHistoryStatuses({
        sessions: [
          session('latest', NOW - 1 * MINUTE, 'wf-a'),
          session('older', NOW - 2 * MINUTE, 'wf-a'),
        ],
        activeSessionId: null,
        tabStatusesByWorkflowId: new Map([['wf-a', signals]]),
        rememberedChatByWorkflowId: new Map([['wf-a', 'older']]),
        liveTurnsBySessionId: new Map(),
      })

      expect(statuses.get('older')).toEqual({
        kind: expectedKind,
        labelKey: expectedLabelKey,
      })
      expect(statuses.get('latest')).toBeUndefined()
    },
  )

  it('omits status for idle tabs and completed runs', () => {
    const statuses = resolveHistoryStatuses({
      sessions: [
        session('completed-chat', NOW - 1 * MINUTE, 'wf-done'),
        session('idle-chat', NOW - 2 * MINUTE, 'wf-idle'),
      ],
      activeSessionId: null,
      tabStatusesByWorkflowId: new Map([
        ['wf-done', idleTabSignals({ workflowStatus: 'completed' })],
        ['wf-idle', idleTabSignals()],
      ]),
      rememberedChatByWorkflowId: new Map(),
      liveTurnsBySessionId: new Map(),
    })

    expect(statuses.size).toBe(0)
  })

  it('attaches a live turn to its own thread without marking a sibling recalled chat busy', () => {
    const statuses = resolveHistoryStatuses({
      sessions: [
        session('recalled-chat', NOW - 1 * MINUTE, 'wf-a'),
        session('background-chat', NOW - 5 * MINUTE, 'wf-a'),
      ],
      activeSessionId: null,
      tabStatusesByWorkflowId: new Map([
        ['wf-a', idleTabSignals({ agentWorking: true })],
      ]),
      rememberedChatByWorkflowId: new Map([['wf-a', 'recalled-chat']]),
      liveTurnsBySessionId: new Map([
        ['background-chat', { awaitingApproval: true }],
      ]),
    })

    expect(statuses.get('background-chat')).toEqual({
      kind: 'waiting',
      labelKey: 'g.agentNeedsApproval',
    })
    expect(statuses.get('recalled-chat')).toBeUndefined()
  })

  it('follows workflow tab priority when multiple signals are present', () => {
    const statuses = resolveHistoryStatuses({
      sessions: [session('s1', NOW, 'wf-a')],
      activeSessionId: 's1',
      tabStatusesByWorkflowId: new Map([
        [
          'wf-a',
          idleTabSignals({
            awaitingApproval: true,
            agentWorking: true,
            agentReplied: true,
            workflowStatus: 'failed',
          }),
        ],
      ]),
      rememberedChatByWorkflowId: new Map(),
      liveTurnsBySessionId: new Map(),
    })

    expect(statuses.get('s1')?.kind).toBe('waiting')
  })
})

describe('formatCompactRelativeTime', () => {
  const translate = (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${String(params.count)}` : key

  it.for([
    ['under one minute', NOW - 30_000, 'g.relativeTime.now'],
    ['minutes', NOW - 4 * MINUTE, 'agent.historyTimeMinutes:4'],
    ['hours', NOW - 2 * HOUR, 'agent.historyTimeHours:2'],
    ['days', NOW - 6 * DAY, 'agent.historyTimeDays:6'],
    ['weeks', NOW - 21 * DAY, 'agent.historyTimeWeeks:3'],
    ['months', NOW - 65 * DAY, 'agent.historyTimeMonths:2'],
    ['years', NOW - 400 * DAY, 'agent.historyTimeYears:1'],
    ['zero timestamp', 0, ''],
    ['non-finite timestamp', Number.NaN, ''],
  ] as const)('formats %s compactly', ([, timestamp, expected]) => {
    expect(formatCompactRelativeTime(timestamp, NOW, translate)).toBe(expected)
  })
})
