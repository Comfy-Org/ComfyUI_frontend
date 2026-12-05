import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type {
  ActivityPart,
  ToolPart
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import ActivityTrace from './ActivityTrace.vue'

function renderTrace(parts: ActivityPart[]) {
  return render(ActivityTrace, {
    props: { parts },
    global: { plugins: [i18n] }
  })
}

describe('ActivityTrace', () => {
  describe('download progress', () => {
    function downloading(
      progress: { downloadBytes?: number; downloadTotalBytes?: number } = {}
    ): ToolPart {
      return {
        type: 'tool',
        callId: 'call-1',
        name: 'bash',
        download: 'flux1-dev.safetensors',
        state: 'streaming',
        ...progress
      }
    }

    it('names the file before any bytes are reported', () => {
      renderTrace([downloading()])
      expect(screen.getByText('Downloading flux1-dev.safetensors')).toBeTruthy()
    })

    it('shows a whole percent once the size is known', () => {
      renderTrace([
        downloading({ downloadBytes: 2_500, downloadTotalBytes: 10_000 })
      ])
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (25%)')
      ).toBeTruthy()
    })

    it('refreshes an existing streaming row as bytes arrive', async () => {
      const { rerender } = renderTrace([
        downloading({ downloadBytes: 2_500, downloadTotalBytes: 10_000 })
      ])
      await rerender({
        parts: [
          downloading({ downloadBytes: 7_500, downloadTotalBytes: 10_000 })
        ]
      })
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (75%)')
      ).toBeTruthy()
    })

    it('shows the size received instead of 0%', () => {
      renderTrace([
        downloading({
          downloadBytes: 5 * 1024 * 1024,
          downloadTotalBytes: 23 * 1024 * 1024 * 1024
        })
      ])
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (5 MB)')
      ).toBeTruthy()
    })

    it('shows the size received while the total is unknown', () => {
      renderTrace([downloading({ downloadBytes: 3 * 1024 * 1024 })])
      expect(
        screen.getByText('Downloading flux1-dev.safetensors (3 MB)')
      ).toBeTruthy()
    })

    it('drops the progress once the download finishes', () => {
      renderTrace([
        {
          ...downloading({ downloadBytes: 10, downloadTotalBytes: 10 }),
          state: 'done',
          ok: true
        }
      ])
      expect(screen.getByText('Downloaded flux1-dev.safetensors')).toBeTruthy()
    })
  })
})
