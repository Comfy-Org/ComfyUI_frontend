import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import ProgressToastItem from '@/platform/assets/components/ModelImportProgressItem.vue'
import type { AssetDownload } from '@/platform/assets/stores/assetDownloadStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      progressToast: {
        finished: 'Finished',
        failed: 'Failed',
        pending: 'Pending',
        ready: 'Ready',
        building: 'Building',
        buildingStep: 'Building {step} of {of}',
        deploying: 'Deploying',
      },
      electronFileDownload: {
        cancel: 'Cancel Download',
        cancelled: 'Canceled',
      },
    },
  },
})

function completedJob(): AssetDownload {
  return {
    taskId: 'task-1',
    assetId: 'asset-1',
    assetName: 'controlnet-canny.safetensors',
    bytesTotal: 100,
    bytesDownloaded: 100,
    progress: 1,
    status: 'completed',
    lastUpdate: Date.now(),
  }
}

describe('ProgressToastItem — completed state', () => {
  it('keeps the finished badge outside the dimmed (opacity-50) subtree', () => {
    render(ProgressToastItem, {
      props: { job: completedJob() },
      global: { plugins: [i18n] },
    })

    const badge = screen.getByText('Finished')
    // oxlint-disable-next-line testing-library/no-node-access -- verifying structural placement of opacity-50 boundary, which is the subject of this fix
    expect(badge.closest('.opacity-50')).toBeNull()

    const assetName = screen.getByText('controlnet-canny.safetensors')
    // oxlint-disable-next-line testing-library/no-node-access -- verifying structural placement of opacity-50 boundary, which is the subject of this fix
    expect(assetName.closest('.opacity-50')).not.toBeNull()
  })
})

describe('ProgressToastItem — cancellation', () => {
  it('offers cancellation for running downloads', async () => {
    const user = userEvent.setup()
    const running = { ...completedJob(), status: 'running' as const }
    const { emitted } = render(ProgressToastItem, {
      props: { job: running },
      global: { plugins: [i18n] },
    })

    const cancelButton = screen.getByRole('button', { name: 'Cancel Download' })
    expect(cancelButton).toHaveTextContent('Cancel Download')
    await user.click(cancelButton)
    expect(emitted().cancel).toEqual([['task-1']])
  })

  it('shows cancelled as terminal without another cancel button', () => {
    const canceled = { ...completedJob(), status: 'cancelled' as const }
    render(ProgressToastItem, {
      props: { job: canceled },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Canceled')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Cancel Download' })).toBeNull()
  })

  it('keeps pending cancellation focusable without emitting again', async () => {
    const user = userEvent.setup()
    const job = { ...completedJob(), status: 'running' as const }
    const { emitted, rerender } = render(ProgressToastItem, {
      props: { job },
      global: { plugins: [i18n] },
    })
    const cancel = screen.getByRole('button', { name: 'Cancel Download' })
    await user.click(cancel)
    await rerender({ job, isCanceling: true })

    expect(cancel).toHaveFocus()
    expect(cancel).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Enter}[Space]')
    await user.click(cancel)
    expect(emitted().cancel).toEqual([['task-1']])

    await rerender({ job, isCanceling: false })
    expect(cancel).not.toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Enter}')
    expect(emitted().cancel).toEqual([['task-1'], ['task-1']])
  })
})

describe('ProgressToastItem — a model a build adds', () => {
  function buildJob(overrides: Partial<AssetDownload>): AssetDownload {
    return {
      ...completedJob(),
      assetId: undefined,
      progress: 0,
      status: 'running',
      source: 'build',
      releaseId: 'r-2',
      buildStep: { kind: 'building' },
      ...overrides,
    }
  }

  it.for([
    { buildStep: { kind: 'building' as const }, shown: 'Building' },
    {
      buildStep: { kind: 'building' as const, step: 4, of: 6 },
      shown: 'Building 4 of 6',
    },
    { buildStep: { kind: 'deploying' as const }, shown: 'Deploying' },
  ])('shows $shown with no Cancel', ({ buildStep, shown }) => {
    render(ProgressToastItem, {
      props: { job: buildJob({ buildStep }) },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText(shown)).toBeVisible()
    expect(screen.queryByText('%', { exact: false })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel Download' })).toBeNull()
  })

  it('says Ready once the deployment runs it', () => {
    render(ProgressToastItem, {
      props: {
        job: buildJob({ status: 'completed', buildStep: undefined }),
      },
      global: { plugins: [i18n] },
    })

    expect(screen.getByText('Ready')).toBeVisible()
    expect(screen.queryByText('Finished')).toBeNull()
  })
})
