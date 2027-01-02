import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import type { HistoryGroups } from '@/workbench/extensions/agent/utils/chatHistoryGroups'
import { buildHistoryGroups } from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import ChatHistoryScreen from './ChatHistoryScreen.vue'

const NOW = new Date(2026, 10, 10, 12).getTime()
const DAY = 24 * 60 * 60 * 1000

function session(overrides: Partial<ChatSession> & { id: string }) {
  return {
    title: overrides.id,
    updatedAt: NOW,
    titleSource: 'server',
    ...overrides,
  } satisfies ChatSession
}

const current = session({
  id: 'current',
  title: 'Deploy plan',
  updatedAt: NOW,
})
const planToday = session({
  id: 'plan-today',
  title: 'Weekly plan',
  preview: 'Help me plan the week',
  workflowId: 'wf-1',
  updatedAt: NOW - 1000,
})
const planEarlier = session({
  id: 'plan-earlier',
  title: 'Old plan',
  updatedAt: NOW - 10 * DAY,
})
const unrelated = session({
  id: 'unrelated',
  title: 'Cats',
  updatedAt: NOW - 2000,
})

function buildGroups(
  sessions: ChatSession[],
  activeSessionId: string | null = 'current',
): HistoryGroups {
  return buildHistoryGroups({
    sessions,
    activeSessionId,
    currentWorkflowId: null,
    workflowsById: new Map([
      ['wf-1', { name: 'Portrait flow', isOpen: false }],
    ]),
    fallbackWorkflowName: 'Untitled workflow',
  })
}

const groups = buildGroups([current, planToday, unrelated, planEarlier])

function renderScreen(
  props: {
    groups?: HistoryGroups
    workflowNameFor?: (s: { workflowId?: string }) => string | undefined
  } = {},
) {
  return render(ChatHistoryScreen, {
    props: { groups, ...props },
    global: { plugins: [i18n] },
  })
}

async function search(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(
    screen.getByRole('combobox', { name: 'Search chat history' }),
    text,
  )
}

describe('ChatHistoryScreen search', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('shows an unfocused search field above the unchanged grouped list', () => {
    renderScreen()

    const field = screen.getByRole('combobox', { name: 'Search chat history' })
    expect(field).toHaveAttribute('placeholder', 'Search chats')
    expect(field).not.toHaveFocus()
    expect(screen.getByRole('region', { name: 'Recent' })).toBeVisible()
    expect(screen.getByRole('region', { name: 'Workflows' })).toBeVisible()
    expect(
      within(screen.getByRole('region', { name: 'Recent' })).getAllByRole(
        'button',
        { name: 'Chat options' },
      ),
    ).toHaveLength(4)
  })

  it('treats a whitespace-only query as no query', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, '   ')

    expect(screen.getByRole('region', { name: 'Recent' })).toBeVisible()
    expect(screen.getByRole('region', { name: 'Workflows' })).toBeVisible()
  })

  it('replaces the grouped list with flat results in recency order', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'plan')

    expect(screen.queryByRole('region', { name: 'Recent' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Workflows' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cats' })).toBeNull()
    expect(
      screen
        .getAllByRole('button', { name: /plan/i })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Deploy plan', 'Weekly plan', 'Old plan'])
  })

  it('orders results by recency even when the current chat is older', async () => {
    const user = userEvent.setup()
    renderScreen({
      groups: buildGroups([
        { ...current, updatedAt: NOW - 5 * DAY },
        planToday,
        unrelated,
        planEarlier,
      ]),
    })

    await search(user, 'plan')

    expect(
      screen
        .getAllByRole('button', { name: /plan/i })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Weekly plan', 'Deploy plan', 'Old plan'])
  })

  it('finds chats inside a collapsed workflow group beyond Recent and keeps the collapse state after clearing', async () => {
    const user = userEvent.setup()
    const deepWorkflowChat = session({
      id: 'deep-workflow',
      title: 'Deep workflow chat',
      workflowId: 'wf-1',
      updatedAt: NOW - 20 * DAY,
    })
    const sixSessions = [
      current,
      session({ id: 'r-2', title: 'Recent 2', updatedAt: NOW - 1000 }),
      session({ id: 'r-3', title: 'Recent 3', updatedAt: NOW - 2000 }),
      session({ id: 'r-4', title: 'Recent 4', updatedAt: NOW - 3000 }),
      session({ id: 'r-5', title: 'Recent 5', updatedAt: NOW - 4000 }),
      deepWorkflowChat,
    ]
    renderScreen({
      groups: buildGroups(sixSessions),
      workflowNameFor: (s) =>
        s.workflowId === 'wf-1' ? 'Portrait flow' : undefined,
    })

    const workflows = screen.getByRole('region', { name: 'Workflows' })
    const portraitGroup = within(workflows).getByRole('button', {
      name: 'Portrait flow',
    })
    await user.click(portraitGroup)
    expect(portraitGroup).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('button', { name: 'Deep workflow chat' }),
    ).toBeNull()

    await search(user, 'deep')
    expect(
      screen.getByRole('button', { name: 'Deep workflow chat' }),
    ).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(
      within(screen.getByRole('region', { name: 'Workflows' })).getByRole(
        'button',
        { name: 'Portrait flow' },
      ),
    ).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('button', { name: 'Deep workflow chat' }),
    ).toBeNull()
  })

  it('announces the result count, then the no-results message, and nothing without a query', async () => {
    const user = userEvent.setup()
    renderScreen()
    const status = () => screen.getByRole('status')

    expect(status()).toHaveTextContent('')

    await search(user, 'plan')
    expect(status()).toHaveTextContent('3 chats found')

    await user.clear(
      screen.getByRole('combobox', { name: 'Search chat history' }),
    )
    await search(user, 'zzzq')
    expect(status()).toHaveTextContent('No chats match "zzzq"')

    await user.clear(
      screen.getByRole('combobox', { name: 'Search chat history' }),
    )
    await search(user, 'weekly')
    expect(status()).toHaveTextContent('1 chat found')
  })

  it('shows title, single-line preview and own date on each result', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'weekly')

    const row = screen.getByRole('button', { name: 'Weekly plan' })
    expect(within(row).getByText('Help me plan the week')).toBeVisible()
    expect(within(row).getByText('Nov 10')).toBeVisible()
  })

  it('shows each result with its own date, not a day header', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'old')

    expect(
      within(screen.getByRole('button', { name: 'Old plan' })).getByText(
        'Oct 31',
      ),
    ).toBeVisible()
  })

  it('shows the workflow name only when it is resolved', async () => {
    const user = userEvent.setup()
    renderScreen({
      workflowNameFor: (s) =>
        s.workflowId === 'wf-1' ? 'Portrait flow' : undefined,
    })

    await search(user, 'plan')

    expect(
      within(screen.getByRole('button', { name: 'Weekly plan' })).getByText(
        'Portrait flow',
        { ignore: '.sr-only' },
      ),
    ).toBeVisible()
    expect(
      screen.getAllByText('Portrait flow', { ignore: '.sr-only' }),
    ).toHaveLength(1)
  })

  it('does not render workflow text when no resolver is provided', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'weekly')

    expect(screen.queryByText('Portrait flow')).toBeNull()
  })

  it('marks a matching current chat and nothing else', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'plan')

    expect(screen.getAllByText('Current chat')).toHaveLength(1)
    expect(
      within(screen.getByRole('button', { name: 'Deploy plan' })).getByText(
        'Current chat',
      ),
    ).toBeVisible()
  })

  it('hides a non-matching current chat while a query is active', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'cats')

    expect(screen.getByRole('button', { name: 'Cats' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Deploy plan' })).toBeNull()
    expect(screen.queryByText('Current chat')).toBeNull()
  })

  it('shows no-results text containing the query', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'zzzq')

    expect(screen.getByText('No chats match "zzzq"')).toBeVisible()
    expect(screen.queryByText('No conversations yet')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Chat options' })).toBeNull()
  })

  it('renders quotes and angle brackets in no-results text without double-escaping', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, "Ryan's <draft>")

    expect(screen.getByText('No chats match "Ryan\'s <draft>"')).toBeVisible()
  })

  it('opens a result through the same select event as a grouped row', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()

    await search(user, 'old')
    await user.click(screen.getByRole('button', { name: 'Old plan' }))

    expect(emitted().select).toEqual([['plan-earlier']])
  })

  it('keeps copy and delete actions on result rows', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()

    await search(user, 'old')
    await user.click(screen.getByRole('button', { name: 'Copy as markdown' }))
    await user.click(screen.getByRole('button', { name: 'Chat options' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(emitted().copyMarkdown).toEqual([['plan-earlier']])
    expect(emitted().delete).toEqual([['plan-earlier']])
  })

  it('restores the grouped list when the query is cleared', async () => {
    const user = userEvent.setup()
    renderScreen()

    await search(user, 'plan')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))

    const recent = screen.getByRole('region', { name: 'Recent' })
    expect(recent).toBeVisible()
    expect(screen.getByRole('region', { name: 'Workflows' })).toBeVisible()
    expect(within(recent).getByRole('button', { name: 'Cats' })).toBeVisible()
  })

  describe('local data wins (BC-13)', () => {
    it('matches and displays a locally renamed chat by its new title only', async () => {
      const user = userEvent.setup()
      const { rerender } = renderScreen()
      await search(user, 'weekly')
      expect(screen.getByRole('button', { name: 'Weekly plan' })).toBeVisible()

      await rerender({
        groups: buildGroups([
          current,
          { ...planToday, title: 'Sprint outline' },
          unrelated,
          planEarlier,
        ]),
      })

      expect(screen.queryByRole('button', { name: 'Weekly plan' })).toBeNull()
      expect(screen.getByText('No chats match "weekly"')).toBeVisible()

      await user.clear(
        screen.getByRole('combobox', { name: 'Search chat history' }),
      )
      await search(user, 'sprint')
      expect(
        screen.getByRole('button', { name: 'Sprint outline' }),
      ).toBeVisible()
    })

    it('drops a locally deleted chat from the results', async () => {
      const user = userEvent.setup()
      const { rerender } = renderScreen()
      await search(user, 'old')
      expect(screen.getByRole('button', { name: 'Old plan' })).toBeVisible()

      await rerender({
        groups: buildGroups([current, planToday, unrelated]),
      })

      expect(screen.queryByRole('button', { name: 'Old plan' })).toBeNull()
      expect(screen.getByText('No chats match "old"')).toBeVisible()
    })
  })
})
