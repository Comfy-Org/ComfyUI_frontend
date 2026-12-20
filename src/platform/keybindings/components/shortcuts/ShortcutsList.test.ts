import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import { render, screen } from '@testing-library/vue'

import ShortcutsList from '@/platform/keybindings/components/shortcuts/ShortcutsList.vue'
import type { ComfyCommandImpl } from '@comfyorg/keybindings/commandStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      shortcuts: {
        subcategories: {
          workflow: 'Workflow',
          node: 'Node',
          queue: 'Queue',
          view: 'View',
          panelControls: 'Panel Controls',
        },
      },
      commands: {
        Workflow_New: { label: 'New Blank Workflow' },
        Node_Add: { label: 'Add Node' },
        Queue_Clear: { label: 'Clear Queue' },
        Special_Keys: { label: 'Special Keys' },
      },
    },
  },
})

describe('ShortcutsList', () => {
  const mockCommands: ComfyCommandImpl[] = [
    {
      id: 'Workflow.New',
      label: 'New Workflow',
      category: 'essentials',
      keybinding: {
        combo: {
          getKeySequences: () => ['Control', 'n'],
        },
      },
    } as ComfyCommandImpl,
    {
      id: 'Node.Add',
      label: 'Add Node',
      category: 'essentials',
      keybinding: {
        combo: {
          getKeySequences: () => ['Shift', 'a'],
        },
      },
    } as ComfyCommandImpl,
    {
      id: 'Queue.Clear',
      label: 'Clear Queue',
      category: 'essentials',
      keybinding: {
        combo: {
          getKeySequences: () => ['Control', 'Shift', 'c'],
        },
      },
    } as ComfyCommandImpl,
  ]

  const mockSubcategories = {
    workflow: [mockCommands[0]],
    node: [mockCommands[1]],
    queue: [mockCommands[2]],
  }

  it('should render shortcuts organized by subcategories', () => {
    render(ShortcutsList, {
      props: {
        subcategories: mockSubcategories,
      },
      global: {
        plugins: [i18n],
      },
    })

    expect(screen.getByText('Workflow')).toBeInTheDocument()
    expect(screen.getByText('Node')).toBeInTheDocument()
    expect(screen.getByText('Queue')).toBeInTheDocument()
    expect(screen.getByText('New Blank Workflow')).toBeInTheDocument()
  })

  it('should format keyboard shortcuts correctly', () => {
    const { container } = render(ShortcutsList, {
      props: {
        subcategories: mockSubcategories,
      },
      global: {
        plugins: [i18n],
      },
    })

    const text = container.textContent
    expect(text).toContain('Ctrl')
    expect(text).toContain('n')
    expect(text).toContain('Shift')
    expect(text).toContain('a')
    expect(text).toContain('c')
  })

  it('should filter out commands without keybindings', () => {
    const commandsWithoutKeybinding: ComfyCommandImpl[] = [
      ...mockCommands,
      {
        id: 'No.Keybinding',
        label: 'No Keybinding',
        category: 'essentials',
        keybinding: null,
      } as ComfyCommandImpl,
    ]

    render(ShortcutsList, {
      props: {
        subcategories: {
          ...mockSubcategories,
          other: [commandsWithoutKeybinding[3]],
        },
      },
      global: {
        plugins: [i18n],
      },
    })

    expect(screen.queryByText('No Keybinding')).not.toBeInTheDocument()
  })

  it('should handle special key formatting', () => {
    const specialKeyCommand: ComfyCommandImpl = {
      id: 'Special.Keys',
      label: 'Special Keys',
      category: 'essentials',
      keybinding: {
        combo: {
          getKeySequences: () => ['Meta', 'ArrowUp', 'Enter', 'Escape', ' '],
        },
      },
    } as ComfyCommandImpl

    const { container } = render(ShortcutsList, {
      props: {
        subcategories: {
          special: [specialKeyCommand],
        },
      },
      global: {
        plugins: [i18n],
      },
    })

    const text = container.textContent
    expect(text, 'Meta renders as Cmd').toContain('Cmd')
    expect(text, 'ArrowUp renders as an arrow').toContain('↑')
    expect(text, 'Enter renders as a return glyph').toContain('↵')
    expect(text, 'Escape renders as Esc').toContain('Esc')
    expect(text, 'a space key renders as Space').toContain('Space')
  })

  it('should use fallback subcategory titles', () => {
    render(ShortcutsList, {
      props: {
        subcategories: {
          unknown: [mockCommands[0]],
        },
      },
      global: {
        plugins: [i18n],
      },
    })

    expect(screen.getByText('unknown')).toBeInTheDocument()
  })
})
