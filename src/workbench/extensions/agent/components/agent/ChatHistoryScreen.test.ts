import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'
import { WORKFLOW_STATUS_I18N_KEYS } from '@/stores/executionStore'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import type {
  ChatHistoryItem,
  HistoryGroups,
  WorkflowHistoryGroup
} from '@/workbench/extensions/agent/utils/chatHistoryGroups'
import {
  buildHistoryGroups,
  EMPTY_HISTORY_GROUPS
} from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import ChatHistoryScreen from './ChatHistoryScreen.vue'

const originalSession: ChatSession = {
  id: 'thread-1',
  title: 'Original title',
  updatedAt: 1,
  titleSource: 'server',
  workflowId: 'wf-1'
}

const secondSession: ChatSession = {
  id: 'thread-2',
  title: 'Second title',
  updatedAt: 2,
  titleSource: 'server',
  workflowId: 'wf-1'
}

function itemOf(
  session: ChatSession,
  overrides: Partial<Omit<ChatHistoryItem, 'session'>> = {}
): ChatHistoryItem {
  return {
    session,
    workflowName: 'Portrait retouch',
    isCurrent: false,
    ...overrides
  }
}

function closedGroup(
  key: string,
  workflowName: string,
  items: ChatHistoryItem[]
): WorkflowHistoryGroup {
  return {
    key,
    workflowId: key,
    workflowName,
    isOpen: false,
    isCurrent: false,
    items
  }
}

function groupsWithTitle(title: string): HistoryGroups {
  const item = itemOf({ ...originalSession, title })
  return {
    recent: [item],
    workflows: [closedGroup('wf-1', 'Portrait retouch', [item])]
  }
}

function groupsWithTwoRows(secondTitle: string): HistoryGroups {
  const first = itemOf(originalSession)
  const second = itemOf({ ...secondSession, title: secondTitle })
  return {
    recent: [first, second],
    workflows: [closedGroup('wf-1', 'Portrait retouch', [first, second])]
  }
}

function renderScreen(groups: HistoryGroups = EMPTY_HISTORY_GROUPS) {
  return render(ChatHistoryScreen, {
    props: { groups },
    global: {
      plugins: [i18n]
    }
  })
}

function recentRegion() {
  return within(screen.getByRole('region', { name: 'Recent' }))
}

async function openRename(
  user: ReturnType<typeof userEvent.setup>,
  rowIndex = 0
): Promise<HTMLInputElement> {
  await user.click(
    recentRegion().getAllByRole('button', { name: 'Chat options' })[rowIndex]
  )
  await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
  return screen.findByRole<HTMLInputElement>('textbox', { name: 'Rename' })
}

describe('ChatHistoryScreen', () => {
  beforeEach(() => {
    vi.useRealTimers()
    i18n.global.locale.value = 'en'
  })

  it('renders a separate back control and Chat history heading without a Recent limit toggle', () => {
    renderScreen()

    expect(
      screen.getByRole('button', { name: 'Back to previous chat' })
    ).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Chat history' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Chat history' })).toBeNull()
    expect(screen.queryByRole('button', { name: '3' })).toBeNull()
    expect(screen.queryByRole('button', { name: '5' })).toBeNull()
  })

  it('shows the exact back tooltip after hovering the control', async () => {
    const user = userEvent.setup()
    renderScreen()

    const back = screen.getByRole('button', {
      name: 'Back to previous chat'
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
    await user.hover(back)

    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'Back to previous chat'
    )
  })

  it('emits back when the back control is clicked', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen()

    await user.click(
      screen.getByRole('button', { name: 'Back to previous chat' })
    )

    expect(emitted().back).toEqual([[]])
  })

  it('renders Recent with workflow subtitles, flat rows for single-chat workflows, and collapsible groups for multi-chat workflows', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    const groups = buildHistoryGroups({
      sessions: [
        {
          id: 'th-1',
          title: 'Fix skin tone',
          updatedAt: now - 4 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-portrait'
        },
        {
          id: 'th-1b',
          title: 'Soften backdrop blur',
          updatedAt: now - 20 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-portrait'
        },
        {
          id: 'th-2',
          title: 'Try ControlNet depth',
          updatedAt: now - 38 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-archviz'
        },
        {
          id: 'th-3',
          title: 'Smooth motion loop',
          updatedAt: now - 2 * 3_600_000,
          titleSource: 'server',
          workflowId: 'wf-closed'
        },
        {
          id: 'th-4',
          title: 'Older closed chat',
          updatedAt: now - 2 * 86_400_000,
          titleSource: 'server',
          workflowId: 'wf-closed'
        }
      ],
      activeSessionId: 'th-1',
      currentWorkflowId: 'wf-portrait',
      workflowsById: new Map([
        ['wf-portrait', { name: 'Portrait retouch', isOpen: true }],
        ['wf-archviz', { name: 'ArchViz LoRA', isOpen: true }],
        ['wf-closed', { name: 'AnimateDiff test', isOpen: false }]
      ]),
      statusBySessionId: new Map([
        ['th-2', { kind: 'waiting', labelKey: 'g.agentNeedsApproval' }],
        ['th-3', { kind: 'failed', labelKey: WORKFLOW_STATUS_I18N_KEYS.failed }]
      ]),
      fallbackWorkflowName: 'Untitled workflow'
    })

    renderScreen(groups)

    const recentSection = screen.getByRole('region', { name: 'Recent' })
    const workflowsSection = screen.getByRole('region', { name: 'Workflows' })

    expect(
      within(recentSection).getByRole('button', { name: 'Fix skin tone' })
    ).toBeVisible()
    expect(within(recentSection).getAllByText('Portrait retouch')).toHaveLength(
      2
    )
    expect(within(recentSection).getByText('ArchViz LoRA')).toBeVisible()
    expect(
      within(recentSection)
        .getAllByTestId('workflow-tab-status')
        .map((icon) => icon.getAttribute('data-status'))
    ).toEqual(['waiting', 'failed'])

    const portraitToggle = within(workflowsSection).getByRole('button', {
      name: 'Portrait retouch'
    })
    const closedToggle = within(workflowsSection).getByRole('button', {
      name: 'AnimateDiff test'
    })

    expect(portraitToggle).toHaveAttribute('aria-expanded', 'true')
    expect(closedToggle).toHaveAttribute('aria-expanded', 'false')
    expect(
      within(workflowsSection).queryByRole('button', { name: 'ArchViz LoRA' })
    ).toBeNull()

    const archvizFlatRow = within(workflowsSection).getByRole('button', {
      name: 'Try ControlNet depth'
    })
    expect(archvizFlatRow).toBeVisible()
    expect(archvizFlatRow).toHaveTextContent('ArchViz LoRA')
    expect(
      within(archvizFlatRow).getByTestId('workflow-tab-status')
    ).toHaveAttribute('data-status', 'waiting')

    expect(
      within(workflowsSection).getByRole('button', { name: 'Fix skin tone' })
    ).toBeVisible()
    expect(
      within(workflowsSection).queryByRole('button', {
        name: 'Older closed chat'
      })
    ).toBeNull()

    await user.click(closedToggle)
    expect(closedToggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(workflowsSection).getByRole('button', {
        name: 'Older closed chat'
      })
    ).toBeVisible()

    await user.click(portraitToggle)
    expect(portraitToggle).toHaveAttribute('aria-expanded', 'false')
    expect(
      within(workflowsSection).queryByRole('button', { name: 'Fix skin tone' })
    ).toBeNull()
  })

  it('orders flat single-chat rows alongside multi-chat groups with duplicate suffixes and muted closed styling', () => {
    const now = Date.now()
    const groups = buildHistoryGroups({
      sessions: [
        {
          id: 'th-current',
          title: 'Current solo chat',
          updatedAt: now - 20 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-current'
        },
        {
          id: 'th-open-group-1',
          title: 'Open group latest',
          updatedAt: now - 2 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-open-group'
        },
        {
          id: 'th-open-group-2',
          title: 'Open group older',
          updatedAt: now - 30 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-open-group'
        },
        {
          id: 'th-open-solo',
          title: 'Open solo chat',
          updatedAt: now - 10 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-open-solo'
        },
        {
          id: 'th-closed-solo-1',
          title: 'Closed draft newest',
          updatedAt: now - 1 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-closed-1'
        },
        {
          id: 'th-closed-group-1',
          title: 'Closed group latest',
          updatedAt: now - 5 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-closed-group'
        },
        {
          id: 'th-closed-group-2',
          title: 'Closed group older',
          updatedAt: now - 50 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-closed-group'
        },
        {
          id: 'th-closed-solo-2',
          title: 'Closed draft older',
          updatedAt: now - 15 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-closed-2'
        }
      ],
      activeSessionId: 'th-current',
      currentWorkflowId: 'wf-current',
      workflowsById: new Map([
        ['wf-current', { name: 'Current solo', isOpen: true }],
        ['wf-open-group', { name: 'Open group', isOpen: true }],
        ['wf-open-solo', { name: 'Open solo', isOpen: true }],
        ['wf-closed-1', { name: 'Unsaved Workflow', isOpen: false }],
        ['wf-closed-group', { name: 'Closed group', isOpen: false }],
        ['wf-closed-2', { name: 'Unsaved Workflow', isOpen: false }]
      ]),
      statusBySessionId: new Map([
        ['th-open-solo', { kind: 'busy', labelKey: 'g.agentWorking' }]
      ]),
      fallbackWorkflowName: 'Untitled workflow'
    })

    renderScreen(groups)

    const workflowsSection = screen.getByRole('region', { name: 'Workflows' })
    const workflowButtons = within(workflowsSection)
      .getAllByRole('button')
      .filter(
        (button) =>
          !['Copy as markdown', 'Chat options'].includes(
            button.getAttribute('aria-label') ?? ''
          )
      )

    expect(
      workflowButtons.map(
        (button) =>
          button.getAttribute('aria-label') ?? button.textContent.trim()
      )
    ).toEqual([
      'Current solo chat',
      'Open group',
      'Open group latest',
      'Open group older',
      'Open solo chat',
      'Closed draft newest',
      'Closed group',
      'Closed draft older'
    ])

    const currentSoloButton = within(workflowsSection).getByRole('button', {
      name: 'Current solo chat'
    })
    expect(currentSoloButton).toHaveTextContent('Current solo')
    expect(currentSoloButton).toHaveClass('text-foreground')
    expect(currentSoloButton).not.toHaveAttribute('aria-expanded')
    expect(
      within(workflowsSection).queryByRole('button', { name: 'Current solo' })
    ).toBeNull()

    const openSoloButton = within(workflowsSection).getByRole('button', {
      name: 'Open solo chat'
    })
    expect(openSoloButton).toHaveTextContent('Open solo')
    expect(openSoloButton).toHaveClass('text-foreground')
    expect(
      within(openSoloButton).getByTestId('workflow-tab-status')
    ).toHaveAttribute('data-status', 'busy')

    const firstClosedButton = within(workflowsSection).getByRole('button', {
      name: 'Closed draft newest'
    })
    expect(firstClosedButton).toHaveTextContent('Unsaved Workflow')
    expect(firstClosedButton).not.toHaveTextContent('Unsaved Workflow (2)')
    expect(firstClosedButton).toHaveClass('text-muted-foreground')

    const secondClosedButton = within(workflowsSection).getByRole('button', {
      name: 'Closed draft older'
    })
    expect(secondClosedButton).toHaveTextContent('Unsaved Workflow (2)')
    expect(secondClosedButton).toHaveClass('text-muted-foreground')
  })

  it('supports select, copy, delete, and single-editor rename on flat single-chat rows in Workflows', async () => {
    const user = userEvent.setup()
    const item = itemOf(originalSession, {
      workflowName: 'Unsaved Workflow (2)'
    })
    const { emitted } = renderScreen({
      recent: [item],
      workflows: [closedGroup('wf-1', 'Unsaved Workflow (2)', [item])]
    })

    const recentSection = screen.getByRole('region', { name: 'Recent' })
    const workflowsSection = screen.getByRole('region', { name: 'Workflows' })

    const flatButton = within(workflowsSection).getByRole('button', {
      name: 'Original title'
    })
    expect(flatButton).toHaveTextContent('Unsaved Workflow (2)')

    await user.click(flatButton)
    await user.click(
      within(workflowsSection).getByRole('button', { name: 'Copy as markdown' })
    )
    await user.click(
      within(workflowsSection).getByRole('button', { name: 'Chat options' })
    )
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))

    expect(screen.getAllByRole('textbox', { name: 'Rename' })).toHaveLength(1)
    expect(
      within(recentSection).getByRole('button', { name: 'Original title' })
    ).toBeVisible()
    const renameInput = within(workflowsSection).getByRole<HTMLInputElement>(
      'textbox',
      { name: 'Rename' }
    )
    await user.clear(renameInput)
    await user.type(renameInput, 'Flat row renamed{Enter}')

    await user.click(
      within(workflowsSection).getByRole('button', { name: 'Chat options' })
    )
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(emitted().select).toEqual([['thread-1']])
    expect(emitted().copyMarkdown).toEqual([['thread-1']])
    expect(emitted().rename).toEqual([['thread-1', 'Flat row renamed']])
    expect(emitted().delete).toEqual([['thread-1']])
  })

  it('expands and keeps the rename editor focused when a closed flat single-chat workflow gains a second chat mid-rename', async () => {
    const user = userEvent.setup()
    const first = itemOf(originalSession)
    const { emitted, rerender } = renderScreen({
      recent: [],
      workflows: [closedGroup('wf-1', 'Portrait retouch', [first])]
    })

    const workflowsSection = screen.getByRole('region', { name: 'Workflows' })
    await user.click(
      within(workflowsSection).getByRole('button', { name: 'Chat options' })
    )
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const input = await within(workflowsSection).findByRole<HTMLInputElement>(
      'textbox',
      { name: 'Rename' }
    )
    await user.clear(input)
    await user.type(input, 'Draft before group')

    const second = itemOf(secondSession)
    await rerender({
      groups: {
        recent: [],
        workflows: [closedGroup('wf-1', 'Portrait retouch', [second, first])]
      }
    })

    const groupToggle = within(workflowsSection).getByRole('button', {
      name: 'Portrait retouch'
    })
    expect(groupToggle).toHaveAttribute('aria-expanded', 'true')
    const movedInput = await within(
      workflowsSection
    ).findByRole<HTMLInputElement>('textbox', { name: 'Rename' })
    expect(movedInput).toHaveFocus()
    expect(movedInput.value).toBe('Draft before group')

    await user.type(movedInput, ' saved{Enter}')
    expect(emitted().rename).toEqual([['thread-1', 'Draft before group saved']])
  })

  it('shows the empty state only while both sections are empty', async () => {
    const { rerender } = renderScreen()

    expect(screen.getByText('No conversations yet')).toBeVisible()

    await rerender({ groups: groupsWithTitle('Original title') })

    expect(screen.queryByText('No conversations yet')).toBeNull()
  })

  it('scopes select, copy, and delete to the invoked row', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTwoRows(''))

    await user.click(screen.getByRole('button', { name: 'Untitled' }))
    await user.click(
      screen.getAllByRole('button', { name: 'Copy as markdown' })[1]
    )
    await user.click(screen.getAllByRole('button', { name: 'Chat options' })[1])
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(emitted().select).toEqual([['thread-2']])
    expect(emitted().copyMarkdown).toEqual([['thread-2']])
    expect(emitted().delete).toEqual([['thread-2']])
    expect(screen.getByRole('button', { name: 'Original title' })).toBeVisible()
    expect(emitted().rename).toBeUndefined()
  })

  it('opens a single rename editor when a chat appears in both Recent and an open workflow', async () => {
    const user = userEvent.setup()
    const item = itemOf(originalSession, { isCurrent: true })
    const { emitted } = renderScreen({
      recent: [item],
      workflows: [
        {
          key: 'wf-1',
          workflowId: 'wf-1',
          workflowName: 'Portrait retouch',
          isOpen: true,
          isCurrent: true,
          items: [item]
        }
      ]
    })

    const recentSection = screen.getByRole('region', { name: 'Recent' })
    const workflowsSection = screen.getByRole('region', { name: 'Workflows' })

    await user.click(
      within(recentSection).getByRole('button', { name: 'Chat options' })
    )
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))

    expect(screen.getAllByRole('textbox', { name: 'Rename' })).toHaveLength(1)
    expect(
      within(workflowsSection).getByRole('button', { name: 'Original title' })
    ).toBeVisible()

    const input = screen.getByRole<HTMLInputElement>('textbox', {
      name: 'Rename'
    })
    await user.clear(input)
    await user.type(input, 'Updated title{Enter}')

    expect(emitted().rename).toEqual([['thread-1', 'Updated title']])
  })

  it('opens and commits a rename on the invoked row only', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTwoRows('Second title'))

    const input = await openRename(user, 1)

    expect(screen.getAllByRole('textbox', { name: 'Rename' })).toHaveLength(1)
    expect(input).toHaveValue('Second title')
    expect(screen.getByRole('button', { name: 'Original title' })).toBeVisible()

    await user.clear(input)
    await user.type(input, 'Second renamed{Enter}')

    expect(emitted().rename).toEqual([['thread-2', 'Second renamed']])
  })

  it('shows the exact copy tooltip on a history row', async () => {
    const user = userEvent.setup()
    renderScreen(groupsWithTitle('Original title'))

    await user.hover(
      recentRegion().getByRole('button', { name: 'Copy as markdown' })
    )

    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'Copy as markdown'
    )
  })

  it('opens a selected inline edit from the history-row menu', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTitle('Original title'))

    await user.click(
      recentRegion().getByRole('button', { name: 'Chat options' })
    )
    const menu = await screen.findByRole('menu')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Rename', 'Delete'])
    await user.click(within(menu).getByRole('menuitem', { name: 'Rename' }))
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Rename'
    })

    expect(input).toHaveFocus()
    expect(input).toHaveValue('Original title')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
    expect(
      recentRegion().queryByRole('button', { name: 'Original title' })
    ).toBeNull()
    expect(emitted().select).toBeUndefined()
  })

  it('emits trimmed rename and renders the parent-updated title', async () => {
    const user = userEvent.setup()
    const { emitted, rerender } = renderScreen(
      groupsWithTitle('Original title')
    )
    const input = await openRename(user)

    await user.clear(input)
    await user.type(input, '  Findable title  {Enter}')

    expect(emitted().rename).toEqual([['thread-1', 'Findable title']])

    await rerender({ groups: groupsWithTitle('Findable title') })

    expect(
      recentRegion().getByRole('button', { name: 'Findable title' })
    ).toBeVisible()
  })

  it('cancels a history-row rename on Escape', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTitle('Original title'))
    const input = await openRename(user)

    await user.clear(input)
    await user.type(input, 'Discarded{Escape}')

    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
    expect(
      recentRegion().getByRole('button', { name: 'Original title' })
    ).toBeVisible()
    expect(screen.queryByText('Discarded')).toBeNull()
    expect(emitted().rename).toBeUndefined()
  })

  it('commits a history-row rename when focus leaves the input', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTitle('Original title'))
    const input = await openRename(user)

    await user.clear(input)
    await user.type(input, 'Kept on blur')
    await user.tab()

    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
    expect(emitted().rename).toEqual([['thread-1', 'Kept on blur']])
  })

  it('returns focus to the options trigger when the menu closes without a rename', async () => {
    const user = userEvent.setup()
    renderScreen(groupsWithTitle('Original title'))

    const trigger = recentRegion().getByRole('button', { name: 'Chat options' })
    await user.click(trigger)
    await screen.findByRole('menuitem', { name: 'Rename' })
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it('still discards the draft on Escape', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTitle('Original title'))
    const input = await openRename(user)

    await user.clear(input)
    await user.type(input, 'Discarded')
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
    expect(
      recentRegion().getByRole('button', { name: 'Original title' })
    ).toBeVisible()
    expect(emitted().rename).toBeUndefined()
  })

  it('keeps the editor focused and the draft intact when the row moves workflow group mid-rename', async () => {
    const user = userEvent.setup()
    const item = itemOf(originalSession)
    const { rerender } = renderScreen({
      recent: [],
      workflows: [
        {
          key: 'wf-1',
          workflowId: 'wf-1',
          workflowName: 'Portrait retouch',
          isOpen: true,
          isCurrent: false,
          items: [item]
        }
      ]
    })
    await user.click(screen.getByRole('button', { name: 'Chat options' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Rename'
    })

    await user.clear(input)
    await user.type(input, 'Half typed')

    await rerender({
      groups: {
        recent: [],
        workflows: [
          {
            key: 'wf-2',
            workflowId: 'wf-2',
            workflowName: 'Lighting study',
            isOpen: true,
            isCurrent: false,
            items: [itemOf({ ...originalSession, workflowId: 'wf-2' })]
          }
        ]
      }
    })

    const moved = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Rename'
    })
    expect(moved).toHaveFocus()
    expect(moved.value).toBe('Half typed')

    await user.type(moved, ' and more')
    expect(moved.value).toBe('Half typed and more')
  })

  it('caps how long a renamed title can grow', async () => {
    const user = userEvent.setup()
    renderScreen(groupsWithTitle('Original title'))
    const input = await openRename(user)

    await user.clear(input)
    await user.paste('x'.repeat(250))

    expect(input.value).toHaveLength(200)
  })

  it('falls back to the untitled label for a whitespace-only title', () => {
    renderScreen(groupsWithTitle('   '))

    expect(
      recentRegion().getByRole('button', { name: 'Untitled' })
    ).toBeVisible()
  })

  it('emits no rename when only surrounding whitespace differs', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTitle('  Padded  '))
    const input = await openRename(user)

    await user.tab()

    expect(input.value).toBe('  Padded  ')
    expect(emitted().rename).toBeUndefined()
  })

  it('commits nothing when the row moves workflow group mid-rename', async () => {
    const user = userEvent.setup()
    const item = itemOf(originalSession)
    const { emitted, rerender } = renderScreen({
      recent: [],
      workflows: [
        {
          key: 'wf-1',
          workflowId: 'wf-1',
          workflowName: 'Portrait retouch',
          isOpen: true,
          isCurrent: false,
          items: [item]
        }
      ]
    })
    await user.click(screen.getByRole('button', { name: 'Chat options' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Rename'
    })

    await user.clear(input)
    await user.type(input, 'Renamed mid-move')

    await rerender({
      groups: {
        recent: [],
        workflows: [
          {
            key: 'wf-2',
            workflowId: 'wf-2',
            workflowName: 'Lighting study',
            isOpen: true,
            isCurrent: false,
            items: [itemOf({ ...originalSession, workflowId: 'wf-2' })]
          }
        ]
      }
    })

    expect(emitted().rename).toBeUndefined()
    expect(
      screen.queryByRole('button', { name: 'Renamed mid-move' })
    ).toBeNull()
  })

  it('ignores empty or unchanged titles', async () => {
    const user = userEvent.setup()
    const { emitted } = renderScreen(groupsWithTitle('Original title'))
    await openRename(user)

    await user.keyboard('{Enter}')
    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
    expect(
      recentRegion().getByRole('button', { name: 'Original title' })
    ).toBeVisible()
    expect(emitted().rename).toBeUndefined()

    const emptyInput = await openRename(user)
    await user.clear(emptyInput)
    await user.type(emptyInput, '   ')
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
    expect(
      recentRegion().getByRole('button', { name: 'Original title' })
    ).toBeVisible()
    expect(emitted().rename).toBeUndefined()
  })

  it.for([
    { state: 'open flat', isOpen: true, siblingInTarget: false },
    { state: 'closed flat', isOpen: false, siblingInTarget: false },
    { state: 'collapsed closed group', isOpen: false, siblingInTarget: true }
  ])(
    'moves the active rename editor and draft to the $state workflow row when a newer chat pushes the 5th Recent chat out',
    async ({ isOpen, siblingInTarget }) => {
      const user = userEvent.setup()
      const cachedSessions: ChatSession[] = [
        {
          id: 'thread-1',
          title: 'Chat 1',
          updatedAt: 500,
          titleSource: 'server',
          workflowId: 'wf-1'
        },
        {
          id: 'thread-2',
          title: 'Chat 2',
          updatedAt: 400,
          titleSource: 'server',
          workflowId: 'wf-1'
        },
        {
          id: 'thread-3',
          title: 'Chat 3',
          updatedAt: 300,
          titleSource: 'server',
          workflowId: 'wf-1'
        },
        {
          id: 'thread-4',
          title: 'Chat 4',
          updatedAt: 200,
          titleSource: 'server',
          workflowId: 'wf-1'
        },
        {
          id: 'thread-5',
          title: 'Chat 5',
          updatedAt: 100,
          titleSource: 'server',
          workflowId: 'wf-target'
        },
        ...(siblingInTarget
          ? [
              {
                id: 'thread-target-older',
                title: 'Older target chat',
                updatedAt: 50,
                titleSource: 'server' as const,
                workflowId: 'wf-target'
              }
            ]
          : [])
      ]
      const workflowsById = new Map([
        ['wf-1', { name: 'Portrait retouch', isOpen: true }],
        ['wf-target', { name: 'Target workflow', isOpen }]
      ])
      const { emitted, rerender } = renderScreen(
        buildHistoryGroups({
          sessions: cachedSessions,
          activeSessionId: null,
          currentWorkflowId: 'wf-1',
          workflowsById,
          fallbackWorkflowName: 'Untitled workflow'
        })
      )

      const recentSection = screen.getByRole('region', { name: 'Recent' })
      await user.click(
        within(recentSection).getAllByRole('button', {
          name: 'Chat options'
        })[4]
      )
      await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
      const input = await screen.findByRole<HTMLInputElement>('textbox', {
        name: 'Rename'
      })
      await user.clear(input)
      await user.type(input, 'Draft title')

      const refreshedSessions: ChatSession[] = [
        {
          id: 'thread-6',
          title: 'Newest chat',
          updatedAt: 600,
          titleSource: 'server',
          workflowId: 'wf-1'
        },
        ...cachedSessions
      ]
      await rerender({
        groups: buildHistoryGroups({
          sessions: refreshedSessions,
          activeSessionId: null,
          currentWorkflowId: 'wf-1',
          workflowsById,
          fallbackWorkflowName: 'Untitled workflow'
        })
      })

      const workflowsSection = screen.getByRole('region', { name: 'Workflows' })
      const movedInput = await within(
        workflowsSection
      ).findByRole<HTMLInputElement>('textbox', { name: 'Rename' })
      expect(screen.getAllByRole('textbox', { name: 'Rename' })).toHaveLength(1)
      expect(movedInput).toHaveFocus()
      expect(movedInput.value).toBe('Draft title')
      expect(emitted().rename).toBeUndefined()

      await user.type(movedInput, ' saved{Enter}')
      expect(emitted().rename).toEqual([['thread-5', 'Draft title saved']])
    }
  )

  it('clears the active rename when the renamed chat is removed from history', async () => {
    const user = userEvent.setup()
    const { emitted, rerender } = renderScreen(
      groupsWithTwoRows('Second title')
    )
    const input = await openRename(user, 1)

    await user.clear(input)
    await user.type(input, 'Half typed')

    await rerender({ groups: groupsWithTitle('Original title') })

    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
    expect(emitted().rename).toBeUndefined()

    await rerender({ groups: groupsWithTwoRows('Second title') })
    expect(screen.queryByRole('textbox', { name: 'Rename' })).toBeNull()
  })
})
