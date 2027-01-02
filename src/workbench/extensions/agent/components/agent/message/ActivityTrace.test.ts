import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { i18n } from '@/i18n'
import type {
  ActivityPart,
  ToolPart,
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import ActivityTrace from './ActivityTrace.vue'

function renderTrace(parts: ActivityPart[], live = false) {
  return render(ActivityTrace, {
    props: { parts, live },
    global: { plugins: [i18n] },
  })
}

describe('ActivityTrace', () => {
  it('updates a mounted failed script as partial evidence arrives', async () => {
    const part: ToolPart = {
      type: 'tool',
      callId: 'script',
      name: 'run_script',
      state: 'done',
      ok: false,
    }
    const { rerender } = renderTrace([part])
    expect(screen.getByText('Run script')).toBeTruthy()
    await rerender({ parts: [{ ...part, partialEdits: true }] })
    expect(
      screen.getByText(
        'Script edits partially applied. Some edits were applied and others were not.',
      ),
    ).toBeTruthy()
  })

  it('BE-24672: says the reasoning was shortened where the stored thinking stops being whole', () => {
    renderTrace([
      { type: 'thinking', text: 'Round one.', state: 'done' },
      { type: 'thinking', text: 'Round two…', state: 'done', truncated: true },
    ])

    const notices = screen.getAllByTestId('agent-thinking-shortened')
    expect(notices).toHaveLength(1)
    expect(notices[0].textContent).toBe(
      'Reasoning shortened: the rest was too long to save.',
    )
  })

  it('shows no notice for a whole trace', () => {
    renderTrace([{ type: 'thinking', text: 'Round one.', state: 'done' }])

    expect(screen.queryByTestId('agent-thinking-shortened')).toBeNull()
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5065566959
  describe('canvas confirmation', () => {
    const confirmed = 'Confirmed on your canvas'

    function deletion(outcome: Partial<ToolPart> = {}): ToolPart {
      return {
        type: 'tool',
        callId: 'delete-1',
        name: 'remove_node',
        state: 'done',
        ok: true,
        canvasConfirmed: true,
        ...outcome,
      }
    }

    it('marks a single confirmed call as confirmed on the canvas', () => {
      renderTrace([deletion()])
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26118#discussion_r5066221704
      const item = screen.getByRole('listitem')
      expect(within(item).getByText(confirmed)).toBeTruthy()
      expect(screen.queryByTitle(confirmed)).toBeNull()
    })

    it.for([
      { name: 'still running', outcome: { state: 'streaming' as const } },
      { name: 'without a verdict', outcome: { canvasConfirmed: undefined } },
      { name: 'failed', outcome: { ok: false } },
    ])('makes no confirmation claim for a call $name', ({ outcome }) => {
      renderTrace([deletion(outcome)])
      expect(screen.queryByText(confirmed)).toBeNull()
    })

    it('makes no confirmation claim for a group mixing a confirmed and an unknown call', () => {
      renderTrace([
        deletion(),
        deletion({ callId: 'delete-2', canvasConfirmed: undefined }),
      ])
      expect(screen.getByText('×2')).toBeTruthy()
      expect(screen.queryByText(confirmed)).toBeNull()
    })
  })

  describe('download progress', () => {
    function downloading(
      progress: { downloadBytes?: number; downloadTotalBytes?: number } = {},
    ): ToolPart {
      return {
        type: 'tool',
        callId: 'call-1',
        name: 'bash',
        download: 'flux1-dev.safetensors',
        state: 'streaming',
        ...progress,
      }
    }

    it('names the file before any bytes are reported', () => {
      renderTrace([downloading()])
      expect(screen.getByText('Downloading flux1-dev.safetensors')).toBeTruthy()
    })

    it('shows a whole percent once the size is known', () => {
      renderTrace([
        downloading({ downloadBytes: 2_500, downloadTotalBytes: 10_000 }),
      ])
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (25%)'),
      ).toBeTruthy()
    })

    it.for([
      { downloadBytes: 29, downloadTotalBytes: 100, percent: 29 },
      {
        downloadBytes: 990_791_918_021_509,
        downloadTotalBytes: Number.MAX_SAFE_INTEGER,
        percent: 10,
      },
    ])(
      'shows exactly $percent% for $downloadBytes of $downloadTotalBytes bytes',
      ({ downloadBytes, downloadTotalBytes, percent }) => {
        renderTrace([downloading({ downloadBytes, downloadTotalBytes })])
        expect(
          screen.getByText(`Downloading flux1-dev.safetensors (${percent}%)`),
        ).toBeTruthy()
      },
    )

    it('refreshes an existing streaming row as bytes arrive', async () => {
      const { rerender } = renderTrace([
        downloading({ downloadBytes: 2_500, downloadTotalBytes: 10_000 }),
      ])
      await rerender({
        parts: [
          downloading({ downloadBytes: 7_500, downloadTotalBytes: 10_000 }),
        ],
      })
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (75%)'),
      ).toBeTruthy()
    })

    it('shows the size received instead of 0%', () => {
      renderTrace([
        downloading({
          downloadBytes: 5 * 1024 * 1024,
          downloadTotalBytes: 23 * 1024 * 1024 * 1024,
        }),
      ])
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (5 MB)'),
      ).toBeTruthy()
    })

    it('shows the size received while the total is unknown', () => {
      renderTrace([downloading({ downloadBytes: 3 * 1024 * 1024 })])
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (3 MB)'),
      ).toBeTruthy()
    })

    it('drops the progress once the download finishes', () => {
      renderTrace([
        {
          ...downloading({ downloadBytes: 10, downloadTotalBytes: 10 }),
          state: 'done',
          ok: true,
        },
      ])
      expect(screen.getByText('Downloaded flux1-dev.safetensors')).toBeTruthy()
    })
  })

  it.for([
    { part: { command: "bob's_a&b.py" }, label: "Running bob's_a&b.py" },
    { part: { download: "bob's_a&b.pt" }, label: "Downloading bob's_a&b.pt" },
    {
      part: { command: "bob's_a&b.py", state: 'done', ok: true },
      label: "Ran bob's_a&b.py",
    },
    {
      part: { download: "bob's_a&b.pt", state: 'done', ok: true },
      label: "Downloaded bob's_a&b.pt",
    },
  ] as const)('shows the name as written in "$label"', ({ part, label }) => {
    renderTrace([
      {
        type: 'tool',
        callId: 'bash-1',
        name: 'bash',
        state: 'streaming',
        ...part,
      },
    ])
    expect(screen.getByText(label)).toBeTruthy()
  })

  describe('command name of a bash call', () => {
    const command = 'python train.py'

    it.for([
      { state: 'streaming', ok: undefined, label: `Running ${command}` },
      { state: 'done', ok: true, label: `Ran ${command}` },
      { state: 'done', ok: false, label: `${command} failed` },
      {
        state: 'done',
        ok: undefined,
        label: `Running ${command} — outcome unknown`,
      },
    ] as const)('reads "$label"', ({ state, ok, label }) => {
      renderTrace([
        { type: 'tool', callId: 'bash-1', name: 'bash', command, state, ok },
      ])
      expect(screen.getByText(label).title).toBe(label)
    })

    it('names a row that was already on screen without a name', async () => {
      const part: ToolPart = {
        type: 'tool',
        callId: 'bash-1',
        name: 'bash',
        state: 'streaming',
      }
      const { rerender } = renderTrace([part])
      expect(screen.getByText('Bash')).toBeTruthy()

      await rerender({ parts: [{ ...part, command }] })
      expect(screen.getByText(`Running ${command}`)).toBeTruthy()
    })
  })

  describe('elapsed time of a running call', () => {
    const START = 1_000_000

    function bash(overrides: Partial<ToolPart> = {}): ToolPart {
      return {
        type: 'tool',
        callId: 'bash-1',
        name: 'bash',
        state: 'streaming',
        startedAtMs: START,
        ...overrides,
      }
    }

    async function advance(ms: number) {
      vi.advanceTimersByTime(ms)
      await nextTick()
    }

    function useClockAtStart() {
      vi.useFakeTimers({ now: START })
    }

    it('appears after ten seconds and keeps counting', async () => {
      useClockAtStart()
      renderTrace([bash()], true)
      const row = screen.getByRole('listitem')

      await advance(9_000)
      expect(row.textContent).toBe('Bash')
      await advance(1_000)
      expect(within(row).getByText('10s')).toBeTruthy()
      await advance(622_000)
      expect(within(row).getByText('10m 32s')).toBeTruthy()
    })

    it('goes away once the call finishes', async () => {
      useClockAtStart()
      const { rerender } = renderTrace([bash()], true)
      await advance(30_000)
      expect(screen.getByText('30s')).toBeTruthy()

      await rerender({
        parts: [bash({ state: 'done', ok: true })],
        live: true,
      })
      expect(screen.getByRole('listitem').textContent).toBe('Bash')
    })

    it('times the running call in a repeated row, not the finished one', async () => {
      useClockAtStart()
      renderTrace(
        [
          bash({ callId: 'bash-0', state: 'done', ok: true }),
          bash({ startedAtMs: START + 20_000 }),
        ],
        true,
      )
      await advance(35_000)
      expect(screen.getByText('15s')).toBeTruthy()
    })

    it.for([
      { why: 'the turn is over', part: bash(), live: false },
      {
        why: 'the start was not seen',
        part: bash({ startedAtMs: undefined }),
        live: true,
      },
    ])('shows nothing when $why', async ({ part, live }) => {
      useClockAtStart()
      renderTrace([part], live)
      await advance(60_000)
      expect(screen.getByRole('listitem').textContent).toBe('Bash')
    })
  })
})
