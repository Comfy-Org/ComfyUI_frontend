import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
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

const groups: HistoryGroups = buildHistoryGroups({
  sessions: [current, planToday, unrelated, planEarlier],
  activeSessionId: 'current',
  currentWorkflowId: null,
  workflowsById: new Map(),
  fallbackWorkflowName: 'Untitled workflow',
})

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

function field() {
  return screen.getByRole<HTMLInputElement>('combobox', {
    name: 'Search chat history',
  })
}

describe('ChatHistoryScreen keyboard path', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('first Esc clears the query, keeps focus in the field and stays in History', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()
    await user.type(field(), 'plan')

    await user.keyboard('{Escape}')

    expect(field()).toHaveValue('')
    expect(field()).toHaveFocus()
    expect(screen.getByRole('region', { name: 'Recent' })).toBeVisible()
    expect(screen.getByRole('region', { name: 'Workflows' })).toBeVisible()
    expect(emitted('back')).toBeUndefined()
  })

  it('a second Esc leaves History', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()
    await user.type(field(), 'plan')

    await user.keyboard('{Escape}{Escape}')

    expect(emitted('back')).toHaveLength(1)
  })

  describe('Esc does not reach the rest of the app (BC-10)', () => {
    const keys: string[] = []
    const record = (event: KeyboardEvent) => keys.push(event.key)

    beforeEach(() => {
      keys.length = 0
      document.addEventListener('keydown', record)
    })
    afterEach(() => document.removeEventListener('keydown', record))

    it('from the field, both when it clears and when it leaves', async () => {
      const user = userEvent.setup()
      renderScreen()
      await user.type(field(), 'plan')
      keys.length = 0

      await user.keyboard('{Escape}{Escape}')

      expect(keys).toEqual([])
    })

    it('from a focused result', async () => {
      const user = userEvent.setup()
      renderScreen()
      await user.type(field(), 'plan')
      await user.keyboard('{ArrowDown}')
      keys.length = 0

      await user.keyboard('{Escape}')

      expect(keys).toEqual([])
    })

    it('from a result action button, clearing the query and returning focus to the field', async () => {
      const user = userEvent.setup()
      const { emitted } = renderScreen()
      await user.type(field(), 'plan')
      await user.click(
        screen.getAllByRole('button', { name: 'Copy as markdown' })[0],
      )
      keys.length = 0

      await user.keyboard('{Escape}')

      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('')
      expect(keys).toEqual([])
      expect(emitted('back')).toBeUndefined()
    })
  })

  it('Esc with an empty query leaves History immediately', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()
    await user.click(field())

    await user.keyboard('{Escape}')

    expect(emitted('back')).toHaveLength(1)
  })

  it('ArrowDown twice then Enter opens the second result like a click', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()
    await user.type(field(), 'plan')

    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Weekly plan' })).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(emitted('select')).toEqual([['plan-today']])
  })

  it('ArrowUp moves back up and from the first result returns to the field', async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(field(), 'plan')

    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
    expect(screen.getByRole('button', { name: 'Deploy plan' })).toHaveFocus()
    await user.keyboard('{ArrowUp}')

    expect(field()).toHaveFocus()
  })

  it('stops at the last result without wrapping', async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(field(), 'plan')

    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}')

    expect(screen.getByRole('button', { name: 'Old plan' })).toHaveFocus()
  })

  it('ArrowDown with no results does nothing', async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(field(), 'zzzq')

    await user.keyboard('{ArrowDown}')

    expect(field()).toHaveFocus()
  })

  it('ArrowDown on an empty query does not leave the field', async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.click(field())

    await user.keyboard('{ArrowDown}')

    expect(field()).toHaveFocus()
  })

  it('Esc on a focused result returns to the field and clears the query', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()
    await user.type(field(), 'plan')
    await user.keyboard('{ArrowDown}')

    await user.keyboard('{Escape}')

    expect(field()).toHaveFocus()
    expect(field()).toHaveValue('')
    expect(emitted('back')).toBeUndefined()
  })

  it('typing while a result is focused continues in the field', async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(field(), 'pla')
    await user.keyboard('{ArrowDown}')

    await user.keyboard('n')

    expect(field()).toHaveFocus()
    expect(field()).toHaveValue('plan')
  })

  it('Esc while renaming a result cancels the rename without leaving History', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()
    await user.type(field(), 'plan')
    await user.click(screen.getAllByRole('button', { name: 'Chat options' })[1])
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    expect(screen.getByRole('textbox', { name: 'Rename' })).toHaveFocus()

    await user.keyboard('{Escape}')

    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
    expect(emitted('back')).toBeUndefined()
  })

  it('labels the results as a list', async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.type(field(), 'plan')

    expect(
      screen.getByRole('list', { name: 'Search results' }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  describe('with the app keybinding handler attached', () => {
    const executed: string[] = []
    let detachKeybindings = () => {}

    beforeEach(() => {
      executed.length = 0
      const commandStore = useCommandStore()
      for (const id of [
        'Workspace.ToggleSidebarTab.node-library',
        'Comfy.Graph.ExitSubgraph',
      ]) {
        commandStore.registerCommand({
          id,
          function: () => {
            executed.push(id)
          },
        })
      }
      const keybindingService = useKeybindingService()
      keybindingService.registerCoreKeybindings()
      const listener = (event: KeyboardEvent) => {
        void keybindingService.keybindHandler(event)
      }
      window.addEventListener('keydown', listener)
      detachKeybindings = () => window.removeEventListener('keydown', listener)
    })

    afterEach(() => {
      detachKeybindings()
    })

    it('typing a character from a focused result updates the query without triggering global keybindings', async () => {
      const user = userEvent.setup()
      renderScreen()
      await user.type(field(), 'pla')
      await user.keyboard('{ArrowDown}')

      await user.keyboard('ns')

      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('plans')
      expect(executed).toEqual([])
    })

    it('typing a character from a focused result inserts at a mid-query caret and keeps the caret there', async () => {
      const user = userEvent.setup()
      renderScreen()
      await user.type(field(), 'plan')
      field().setSelectionRange(3, 3)
      await user.keyboard('{ArrowDown}')

      await user.keyboard('i')

      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('plain')
      expect(field().selectionStart).toBe(4)
      expect(field().selectionEnd).toBe(4)
      expect(executed).toEqual([])

      await user.keyboard('x')
      expect(field()).toHaveValue('plaixn')
    })

    it('typing a character from a focused result replaces the search field selection', async () => {
      const user = userEvent.setup()
      renderScreen()
      await user.type(field(), 'plan')
      field().setSelectionRange(3, 4)
      await user.keyboard('{ArrowDown}')

      await user.keyboard('y')

      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('play')
      expect(field().selectionStart).toBe(4)
      expect(field().selectionEnd).toBe(4)
      expect(executed).toEqual([])
    })

    it('does not steal focus when another control receives focus before deferred restore runs', async () => {
      const user = userEvent.setup()
      renderScreen()
      await user.type(field(), 'plan')
      await user.click(
        screen.getAllByRole('button', { name: 'Chat options' })[1],
      )
      await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
      expect(screen.getByRole('textbox', { name: 'Rename' })).toHaveFocus()

      const backButton = screen.getByRole('button', {
        name: 'Back to previous chat',
      })
      window.addEventListener(
        'keydown',
        () => {
          backButton.focus()
        },
        { once: true },
      )

      await user.keyboard('{Escape}')

      expect(backButton).toHaveFocus()
    })

    it('cancelling a result rename restores focus to search so the next Escape clears the query without running ExitSubgraph', async () => {
      const user = userEvent.setup()
      renderScreen()
      await user.type(field(), 'plan')
      await user.click(
        screen.getAllByRole('button', { name: 'Chat options' })[1],
      )
      await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
      expect(screen.getByRole('textbox', { name: 'Rename' })).toHaveFocus()

      await user.keyboard('{Escape}')
      expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()

      await user.keyboard('{Escape}')
      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('')
      expect(executed).toEqual([])
    })

    it('removing the focused result on refresh restores focus to search so Escape clears the query without running ExitSubgraph', async () => {
      const user = userEvent.setup()
      const { rerender } = renderScreen()
      await user.type(field(), 'plan')
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('button', { name: 'Deploy plan' })).toHaveFocus()

      await rerender({
        groups: buildHistoryGroups({
          sessions: [planToday, unrelated, planEarlier],
          activeSessionId: null,
          currentWorkflowId: null,
          workflowsById: new Map(),
          fallbackWorkflowName: 'Untitled workflow',
        }),
      })

      await user.keyboard('{Escape}')
      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('')
      expect(executed).toEqual([])
    })

    it('removing the last matching result on refresh restores focus to search so Escape clears the query without running ExitSubgraph', async () => {
      const user = userEvent.setup()
      const { rerender } = renderScreen()
      await user.type(field(), 'Deploy plan')
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('button', { name: 'Deploy plan' })).toHaveFocus()

      await rerender({
        groups: buildHistoryGroups({
          sessions: [unrelated],
          activeSessionId: null,
          currentWorkflowId: null,
          workflowsById: new Map(),
          fallbackWorkflowName: 'Untitled workflow',
        }),
      })

      await user.keyboard('{Escape}')
      expect(field()).toHaveFocus()
      expect(field()).toHaveValue('')
      expect(executed).toEqual([])
    })
  })
})
