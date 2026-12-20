import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type { ToolPart } from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import ActivityTrace from './ActivityTrace.vue'
import WorkSummary from './WorkSummary.vue'

function tool(
  callId: string,
  name: string,
  state: ToolPart['state'],
  ok?: boolean,
  durationMs?: number,
): ToolPart {
  return { type: 'tool', callId, name, state, ok, durationMs }
}

describe('ActivityTrace', () => {
  it('falls back to the bare label before any narration arrives', () => {
    render(ActivityTrace, {
      props: { parts: [{ type: 'thinking', text: '', state: 'streaming' }] },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Thinking...')).toBeInTheDocument()
    expect(screen.getByRole('listitem').textContent.trim()).toBe('Thinking...')
  })

  it('keeps an apostrophe out of i18n parameter escaping', () => {
    render(ActivityTrace, {
      props: {
        parts: [
          { type: 'thinking', text: "I'll build a graph", state: 'done' },
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getByRole('listitem').textContent).toContain(
      "I'll build a graph",
    )
  })

  it('renders thinking and tool steps as one flat list in event order', () => {
    render(ActivityTrace, {
      props: {
        parts: [
          { type: 'thinking', text: 'Inspecting the graph', state: 'done' },
          tool('c1', 'list_slots', 'done', true),
          { type: 'thinking', text: 'Applying the edit', state: 'done' },
          tool('c2', 'set_widget', 'done', true),
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(
      screen
        .getAllByRole('listitem')
        .map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Inspecting the graph',
      'List slots',
      'Applying the edit',
      'Set widget',
    ])
  })

  it('keeps timing information out of settled rows', async () => {
    const { rerender } = render(ActivityTrace, {
      props: {
        parts: [
          {
            type: 'thinking',
            text: 'Inspecting the graph',
            state: 'streaming',
          },
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getByRole('listitem')).toHaveTextContent(
      /^Inspecting the graph$/,
    )

    await rerender({
      parts: [
        {
          type: 'thinking',
          text: 'Inspecting the graph',
          state: 'done',
          durationMs: 1400,
        },
        tool('c1', 'list_slots', 'streaming'),
      ],
    })

    const [thinking, nextStep] = screen.getAllByRole('listitem')
    expect(thinking).toHaveTextContent(/^Inspecting the graph$/)
    expect(screen.queryByText('1.4s')).not.toBeInTheDocument()
    expect(nextStep).toHaveTextContent('List slots')
  })

  it('folds a same-name re-run into one counted step', () => {
    render(ActivityTrace, {
      props: {
        parts: [
          tool('c1', 'add_node', 'done', true, 1300),
          tool('c2', 'add_node', 'done', true, 200),
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getAllByText('Add node')).toHaveLength(1)
    expect(screen.getByText('×2')).toBeInTheDocument()
    expect(screen.queryByText('1.5s')).not.toBeInTheDocument()
  })

  it('maps known tools to friendly labels and humanizes the rest', () => {
    render(ActivityTrace, {
      props: {
        parts: [
          tool('c1', 'new_tab', 'done', true),
          tool('c2', 'switch_tab', 'done', true),
          tool('c3', 'remember', 'done', true),
          tool('c4', 'forget', 'done', true),
          tool('c5', 'constructor', 'done', true),
          tool('c6', 'resize_image_node', 'done', true),
          tool('c7', 'new_tab', 'streaming'),
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Opened a new tab')).toBeInTheDocument()
    expect(screen.getByText('Switched tabs')).toBeInTheDocument()
    expect(screen.getByText('Saved a preference')).toBeInTheDocument()
    expect(screen.getByText('Forgot a preference')).toBeInTheDocument()
    expect(screen.getByText('Constructor')).toBeInTheDocument()
    expect(screen.getByText('Resize image node')).toBeInTheDocument()
    expect(screen.getByText('Opening a new tab')).toBeInTheDocument()
  })

  it('distinguishes unknown, successful, and failed tool outcomes', () => {
    render(ActivityTrace, {
      props: {
        parts: [
          tool('c1', 'remember', 'done', true),
          tool('c2', 'remember', 'done'),
          tool('c3', 'new_tab', 'done', true),
          tool('c4', 'switch_tab', 'done', false),
          tool('c5', 'run', 'done'),
          tool('c6', 'list_slots', 'done', true),
          tool('c7', 'set_widget', 'done', false),
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByText('Saving a preference — outcome unknown'),
    ).toBeInTheDocument()
    expect(screen.getByText('×2')).toBeInTheDocument()
    expect(screen.getByText('Opened a new tab')).toBeInTheDocument()
    expect(screen.getByText('Switching tabs failed')).toBeInTheDocument()
    expect(screen.getByText('Run')).toBeInTheDocument()
    expect(screen.getByText('List slots')).toBeInTheDocument()
    expect(screen.getByText('Set widget')).toBeInTheDocument()
  })

  it('names the skill while it loads and after it finishes', async () => {
    const { rerender } = render(ActivityTrace, {
      props: {
        parts: [
          {
            ...tool('c1', 'load_skill', 'streaming'),
            skill: 'comfy-director',
          },
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Loading comfy-director')).toBeInTheDocument()

    await rerender({
      parts: [
        {
          ...tool('c1', 'load_skill', 'done', true),
          skill: 'comfy-director',
        },
      ],
    })

    expect(screen.getByText('Loaded comfy-director')).toBeInTheDocument()
  })

  it('names the model file while the agent downloads it and after', async () => {
    const download = 'flux1-dev.safetensors'
    const { rerender } = render(ActivityTrace, {
      props: { parts: [{ ...tool('c1', 'bash', 'streaming'), download }] },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByText('Downloading flux1-dev.safetensors'),
    ).toHaveAttribute('title', 'Downloading flux1-dev.safetensors')
    expect(screen.queryByText('Bash')).not.toBeInTheDocument()

    await rerender({
      parts: [{ ...tool('c1', 'bash', 'done', true), download }],
    })
    expect(
      screen.getByText('Downloaded flux1-dev.safetensors'),
    ).toBeInTheDocument()

    await rerender({
      parts: [{ ...tool('c1', 'bash', 'done', false), download }],
    })
    expect(
      screen.getByText('Failed to download flux1-dev.safetensors'),
    ).toBeInTheDocument()
  })

  it('keeps the plain tool label for a bash call that downloads nothing', () => {
    render(ActivityTrace, {
      props: { parts: [tool('c1', 'bash', 'streaming')] },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Bash')).toBeInTheDocument()
  })

  it('names a skill load that finishes with an error', () => {
    render(ActivityTrace, {
      props: {
        parts: [
          {
            ...tool('c1', 'load_skill', 'done', false),
            skill: 'broken-skill',
          },
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Failed to load broken-skill')).toBeInTheDocument()
    expect(screen.queryByText('Loaded broken-skill')).not.toBeInTheDocument()
  })

  it('renders a missing skill outcome neutrally', () => {
    render(ActivityTrace, {
      props: {
        parts: [
          {
            ...tool('c1', 'load_skill', 'done'),
            skill: 'comfy-director',
          },
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByText('Loading comfy-director — outcome unknown'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Loaded comfy-director')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Failed to load comfy-director'),
    ).not.toBeInTheDocument()
  })

  it('updates a generic loading label when the skill name arrives', async () => {
    const { rerender } = render(ActivityTrace, {
      props: { parts: [tool('c1', 'load_skill', 'streaming')] },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Load skill')).toBeInTheDocument()

    await rerender({
      parts: [
        {
          ...tool('c1', 'load_skill', 'streaming'),
          skill: 'comfy-director',
        },
      ],
    })

    expect(screen.getByText('Loading comfy-director')).toBeInTheDocument()
  })
})

describe('WorkSummary', () => {
  it('shows the total elapsed work in the collapsed label', () => {
    render(WorkSummary, {
      props: {
        parts: [
          {
            type: 'thinking',
            text: 'Inspecting the graph',
            state: 'done',
            durationMs: 100,
          },
          tool('c1', 'add_node', 'done', true, 1300),
          tool('c2', 'switch_tab', 'done', true, 900),
          tool('c3', 'list_slots', 'done', true),
        ],
      },
      global: { plugins: [i18n] },
    })

    const trigger = screen.getByRole('button', {
      name: 'Worked for 3 seconds',
    })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Add node')).not.toBeInTheDocument()
  })

  it('formats a minute or more as minutes and seconds', () => {
    render(WorkSummary, {
      props: {
        parts: [
          tool('c1', 'add_node', 'done', true, 59_100),
          tool('c2', 'switch_tab', 'done', true, 2_000),
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByRole('button', { name: 'Worked for 1m 2s' }),
    ).toBeInTheDocument()
  })

  it('reveals the whole trace on click', async () => {
    render(WorkSummary, {
      props: {
        parts: [
          {
            type: 'thinking',
            text: 'Inspecting the graph',
            state: 'done',
            durationMs: 100,
          },
          tool('c1', 'add_node', 'done', true, 1300),
        ],
      },
      global: { plugins: [i18n] },
    })

    await userEvent.click(screen.getByRole('button'))

    const rows = within(screen.getByRole('list'))
    expect(rows.getByText('Add node')).toBeInTheDocument()

    expect(screen.queryByText('0.1s')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Thought/)).not.toBeInTheDocument()
    expect(screen.getByText('Inspecting the graph')).toBeInTheDocument()
  })

  it('stays collapsed even when a call failed', () => {
    render(WorkSummary, {
      props: {
        parts: [
          tool('c1', 'add_node', 'done', true, 200),
          tool('c2', 'set_widget', 'done', false, 300),
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Set widget')).not.toBeInTheDocument()
  })

  it('uses the same label when no timings arrived', () => {
    render(WorkSummary, {
      props: { parts: [tool('c1', 'add_node', 'done', true)] },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByRole('button', { name: /^worked$/i }),
    ).toBeInTheDocument()
  })

  it('does not claim completed work while a successful canvas write awaits observation', () => {
    render(WorkSummary, {
      props: { parts: [tool('c1', 'add_node', 'streaming', true)] },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByRole('button', { name: /not confirmed on your canvas/i }),
    ).toBeInTheDocument()
  })

  it('warns when a successful canvas write settled without observation', () => {
    render(WorkSummary, {
      props: {
        parts: [
          { ...tool('c1', 'add_node', 'done', true), canvasConfirmed: false },
        ],
      },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByRole('button', { name: /not confirmed on your canvas/i }),
    ).toBeInTheDocument()
  })
})

describe('step entrance', () => {
  it('keeps the rows already on screen when a step arrives', async () => {
    const { rerender } = render(ActivityTrace, {
      props: {
        parts: [
          tool('c1', 'add_node', 'done', true, 100),
          tool('c2', 'set_widget', 'done', true, 200),
        ],
        live: true,
      },
      global: { plugins: [i18n] },
    })

    const before = screen.getAllByRole('listitem')
    expect(before).toHaveLength(2)

    await rerender({
      parts: [
        tool('c1', 'add_node', 'done', true, 100),
        tool('c2', 'set_widget', 'done', true, 200),
        tool('c3', 'ls_nodes', 'streaming'),
      ],
      live: true,
    })

    const after = screen.getAllByRole('listitem')
    expect(after).toHaveLength(3)
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(before).not.toContain(after[2])
  })
})
