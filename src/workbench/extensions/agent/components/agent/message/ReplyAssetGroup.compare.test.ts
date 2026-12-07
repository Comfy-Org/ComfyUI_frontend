import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { provideWebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import type { WebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { reportError } from '@comfyorg/telemetry/reportError'

import { i18n } from '@/i18n'
import { useWorkspaceSession } from '@/platform/workspace/ports/workspaceSession'
import { api } from '@/scripts/api'
import {
  AGENT_TURN_COMPARE_PAIRS,
  resetCompareFreshnessCache
} from '@/workbench/extensions/agent/composables/agent/useBoundComparePairs'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import type { ReplyAsset } from '@/workbench/extensions/agent/utils/replyAssets'
import { classifyAssetUrl } from '@/workbench/extensions/agent/utils/replyAssets'

import ReplyAssetGroup from './ReplyAssetGroup.vue'

const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock(import('@/platform/workspace/ports/workspaceSession'), { spy: true })
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn()
}))
vi.mock(import('@/platform/assets/utils/assetPreviewUtil'), () => ({
  findOutputAsset: vi.fn(async () => undefined),
  findServerPreviewUrl: vi.fn(async () => null),
  isAssetPreviewSupported: () => false
}))

const pair: ComparePair = {
  v: 1,
  kind: 'upscale',
  before: { filename: 'photo.png', subfolder: '', type: 'input' },
  after: { node_id: '9', filename: 'up.png', subfolder: '', type: 'output' },
  align: 'exact',
  job_id: 'job-1',
  job_started_at: '2026-12-04T10:00:00Z'
}

function asset(query: string): ReplyAsset {
  const classified = classifyAssetUrl(`/api/view?${query}`)
  if (!classified) throw new Error(query)
  return classified
}

const upscaled = asset('filename=up.png&subfolder=&type=output')
const unrelated = asset('filename=other.png&subfolder=&type=output')

function renderGroup(
  assets: ReplyAsset[],
  { pairs = [] }: { pairs?: ComparePair[] } = {}
) {
  return render(ReplyAssetGroup, {
    props: { assets },
    global: {
      plugins: [i18n],
      provide: { [AGENT_TURN_COMPARE_PAIRS]: pairs },
      stubs: {
        MediaLightbox: { template: '<div data-testid="lightbox" />' },
        AgentCompareLightbox: {
          props: ['afterUrl', 'beforeUrl', 'align'],
          emits: ['unavailable'],
          template: `<div data-testid="compare-lightbox" :data-after="afterUrl" :data-before="beforeUrl">
            <button @click="$emit('unavailable')">fail inspector image</button>
          </div>`
        }
      }
    }
  })
}

const BEFORE_JOB = 'Fri, 04 Dec 2026 09:00:00 GMT'
const AFTER_JOB = 'Fri, 04 Dec 2026 11:00:00 GMT'

function imageResponse(status: number, modified?: string): Response {
  return new Response(status === 200 ? new Blob(['image']) : null, {
    status,
    headers: modified ? { 'Last-Modified': modified } : {}
  })
}

function lastModified(value: string | null) {
  return vi.spyOn(api, 'fetchApi').mockResolvedValue(
    new Response(new Blob(['image']), {
      status: 200,
      headers: value ? { 'Last-Modified': value } : {}
    })
  )
}

describe('ReplyAssetGroup compare pairs', () => {
  beforeEach(() => {
    distribution.isCloud = true
    resetCompareFreshnessCache()
  })

  it('renders a bound image as a compare tile and leaves the rest plain', () => {
    renderGroup([upscaled, unrelated], { pairs: [pair] })

    expect(screen.getAllByTestId('reply-compare-asset')).toHaveLength(1)
    expect(screen.getByTestId('reply-compare-before')).toHaveAttribute(
      'src',
      api.apiURL('/view?filename=photo.png&subfolder=&type=input')
    )
    expect(screen.getAllByTestId('reply-image-preview')).toHaveLength(1)
  })

  it.for([
    {
      type: 'team',
      result: asset('filename=up.png&subfolder=&type=output&workspace_id=ws-7'),
      before:
        '/api/view?filename=photo.png&subfolder=&type=input&workspace_id=ws-7',
      ordinary: null
    },
    { type: 'team', result: upscaled, before: null, ordinary: upscaled.url },
    {
      type: 'personal',
      result: upscaled,
      before:
        '/api/view?filename=photo.png&subfolder=&type=input&workspace_id=ws-7',
      ordinary: null
    }
  ] as const)(
    'renders the comparison according to $type workspace policy for $result.url',
    ({ type, result, before, ordinary }) => {
      vi.mocked(useWorkspaceSession).mockReturnValue(
        fromPartial<ReturnType<typeof useWorkspaceSession>>({
          currentWorkspace: {
            id: 'ws-7',
            name: 'Workspace',
            type,
            role: 'owner'
          }
        })
      )
      onTestFinished(
        provideWebSessionRequests(
          fromPartial<WebSessionRequests>({ workspaceId: () => 'ws-7' })
        )
      )
      renderGroup([result], { pairs: [pair] })

      expect(
        screen.queryByTestId('reply-compare-before')?.getAttribute('src') ??
          null
      ).toBe(before)
      expect(
        screen.queryByTestId('reply-image-preview')?.getAttribute('src') ?? null
      ).toBe(ordinary)
    }
  )

  it('renders exactly as today when the turn declared no pairs', () => {
    const fetchApi = vi.spyOn(api, 'fetchApi')
    renderGroup([upscaled, unrelated])

    expect(screen.queryByTestId('reply-compare-asset')).toBeNull()
    expect(screen.getAllByTestId('reply-image-preview')).toHaveLength(2)
    expect(fetchApi).not.toHaveBeenCalled()
  })

  it('opens the compare lightbox from Inspect', async () => {
    renderGroup([upscaled], { pairs: [pair] })

    await userEvent.click(
      screen.getByRole('button', { name: 'Inspect before and after' })
    )

    const lightbox = screen.getByTestId('compare-lightbox')
    expect(lightbox).toHaveAttribute('data-after', upscaled.url)
    expect(screen.queryByTestId('lightbox')).toBeNull()
  })

  it('closes the inspector for a plain tile when its image fails', async () => {
    renderGroup([upscaled], { pairs: [pair] })
    await userEvent.click(
      screen.getByRole('button', { name: 'Inspect before and after' })
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'fail inspector image' })
    )

    expect(screen.queryByTestId('compare-lightbox')).toBeNull()
    expect(screen.queryByTestId('reply-compare-asset')).toBeNull()
    expect(screen.getByTestId('reply-image-preview')).toBeInTheDocument()
  })

  it('opens the result alone in the usual viewer from Open result', async () => {
    renderGroup([upscaled], { pairs: [pair] })

    await userEvent.click(
      screen.getByRole('button', { name: 'Open result: up.png' })
    )

    expect(screen.getByTestId('lightbox')).toBeInTheDocument()
    expect(screen.queryByTestId('compare-lightbox')).toBeNull()
  })

  it('falls back to the plain tile when the Before fails to load', async () => {
    renderGroup([upscaled], { pairs: [pair] })

    await fireEvent.error(screen.getByTestId('reply-compare-before'))

    expect(screen.queryByTestId('reply-compare-asset')).toBeNull()
    expect(screen.getByTestId('reply-image-preview')).toBeInTheDocument()
  })

  describe('on Local', () => {
    beforeEach(() => {
      distribution.isCloud = false
    })

    it('shows the slider once the Before predates the job', async () => {
      const fetchApi = lastModified('Fri, 04 Dec 2026 09:00:00 GMT')
      renderGroup([upscaled], { pairs: [pair] })

      expect(screen.queryByTestId('reply-compare-asset')).toBeNull()
      expect(
        await screen.findByTestId('reply-compare-asset')
      ).toBeInTheDocument()
      const before = screen.getByTestId('reply-compare-before')
      expect(before.getAttribute('src')).toMatch(/^blob:/)
      await userEvent.click(
        screen.getByRole('button', { name: 'Inspect before and after' })
      )
      expect(screen.getByTestId('compare-lightbox')).toHaveAttribute(
        'data-before',
        before.getAttribute('src')
      )
      expect(fetchApi).toHaveBeenCalledExactlyOnceWith(
        '/view?filename=photo.png&subfolder=&type=input',
        { cache: 'no-store' }
      )
    })

    it.for([
      [
        'was overwritten after the job started',
        'Fri, 04 Dec 2026 11:00:00 GMT'
      ],
      ['has no Last-Modified header', null]
    ] as const)(
      'keeps the plain tile when the Before %s',
      async ([, value]) => {
        lastModified(value)
        renderGroup([upscaled], { pairs: [pair] })

        await vi.advanceTimersByTimeAsync(0)
        expect(screen.queryByTestId('reply-compare-asset')).toBeNull()
        expect(screen.getByTestId('reply-image-preview')).toBeInTheDocument()
      }
    )

    it.for([null, 'not a date'])(
      'asks again on the next mount after an unusable header (%s)',
      async (header) => {
        lastModified(header)
        const first = renderGroup([upscaled], { pairs: [pair] })
        await vi.advanceTimersByTimeAsync(0)
        first.unmount()

        lastModified('Fri, 04 Dec 2026 09:00:00 GMT')
        renderGroup([upscaled], { pairs: [pair] })

        expect(
          await screen.findByTestId('reply-compare-asset')
        ).toBeInTheDocument()
      }
    )

    it.for([
      [
        'fresh, then overwritten',
        () => Promise.resolve(imageResponse(200, BEFORE_JOB)),
        () => Promise.resolve(imageResponse(200, AFTER_JOB)),
        false
      ],
      [
        'a rejected request, then fresh',
        () => Promise.reject(new Error('offline')),
        () => Promise.resolve(imageResponse(200, BEFORE_JOB)),
        true
      ],
      [
        'a 503, then fresh',
        () => Promise.resolve(imageResponse(503)),
        () => Promise.resolve(imageResponse(200, BEFORE_JOB)),
        true
      ]
    ] as const)(
      'asks again on the next mount: %s',
      async ([, firstAnswer, nextAnswer, compares]) => {
        const fetchApi = vi
          .spyOn(api, 'fetchApi')
          .mockImplementationOnce(firstAnswer)
          .mockImplementationOnce(nextAnswer)
        const first = renderGroup([upscaled], { pairs: [pair] })
        await vi.advanceTimersByTimeAsync(0)
        first.unmount()

        renderGroup([upscaled], { pairs: [pair] })
        await vi.advanceTimersByTimeAsync(0)

        expect(fetchApi).toHaveBeenCalledTimes(2)
        expect(screen.queryByTestId('reply-compare-asset') !== null).toBe(
          compares
        )
      }
    )

    it('reports a rejected freshness request', async () => {
      const error = new Error('offline')
      vi.spyOn(api, 'fetchApi').mockRejectedValue(error)

      renderGroup([upscaled], { pairs: [pair] })

      await waitFor(() =>
        expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
          surface: 'agent',
          errorType: 'failure_checking_agent_compare_input_freshness',
          level: 'warning'
        })
      )
      expect(screen.getByTestId('reply-image-preview')).toBeInTheDocument()
    })

    it('caps warnings across failed remounts without preventing recovery', async () => {
      const fetchApi = vi
        .spyOn(api, 'fetchApi')
        .mockRejectedValueOnce(new Error('first failure'))
        .mockRejectedValueOnce(new Error('second failure'))
        .mockRejectedValueOnce(new Error('third failure'))
        .mockRejectedValueOnce(new Error('over budget'))
        .mockResolvedValueOnce(imageResponse(200, BEFORE_JOB))

      async function failMount() {
        const group = renderGroup([upscaled], { pairs: [pair] })
        await vi.advanceTimersByTimeAsync(0)
        group.unmount()
      }

      await failMount()
      await failMount()
      await failMount()
      await failMount()
      renderGroup([upscaled], { pairs: [pair] })

      expect(await screen.findByTestId('reply-compare-asset')).toBeVisible()
      expect(fetchApi).toHaveBeenCalledTimes(5)
      expect(reportError).toHaveBeenCalledTimes(3)
    })

    it('shares one in-flight check between concurrent mounts', async () => {
      const fetchApi = lastModified('Fri, 04 Dec 2026 09:00:00 GMT')
      renderGroup([upscaled], { pairs: [pair] })
      renderGroup([upscaled], { pairs: [pair] })

      await waitFor(() =>
        expect(screen.getAllByTestId('reply-compare-asset')).toHaveLength(2)
      )
      expect(fetchApi).toHaveBeenCalledOnce()
    })
  })
})
