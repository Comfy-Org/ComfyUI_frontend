import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type {
  ActivityPart,
  ToolPart,
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import ActivityTrace from './ActivityTrace.vue'

function renderTrace(parts: ActivityPart[]) {
  return render(ActivityTrace, {
    props: { parts },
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
    await rerender({ parts: [{ ...part, partialEdits: {} }] })
    expect(
      screen.getByText(
        'Script edits partially applied. Some edits were applied and others were not.',
      ),
    ).toBeTruthy()
    await rerender({
      parts: [
        { ...part, partialEdits: { counts: { applied: 1, remaining: 2 } } },
      ],
    })
    expect(
      screen.getByText(
        'Script edits partially applied. Applied 1, remaining 2.',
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
})
