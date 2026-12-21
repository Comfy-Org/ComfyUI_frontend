import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { DEPLOYMENT_LISTING_CACHE_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import type {
  WorkspaceDeployment,
  WorkspaceDeploymentList,
} from '@/platform/workspace/api/workspaceApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import {
  handledNotRunningDeployment,
  notRunningRefusal,
} from './notRunningDeploymentRun'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: false,
  isNightly: false,
}))

const PICKED = 'dep-8bdb0000-0000-4000-8000-000000000001'
const OTHER = 'dep-c3c3c3c3-0000-4000-8000-000000000003'

function refusal(
  message: string,
  {
    status = 400,
    type = 'PLATFORM_REFUSED',
    fields = {},
  }: { status?: number; type?: string; fields?: Record<string, unknown> } = {},
): PromptExecutionError {
  return new PromptExecutionError(
    { error: { type, message, details: '', ...fields }, node_errors: {} },
    status,
  )
}

const stoppedRefusal = (
  deploymentId = PICKED,
  status = 'stopped',
  fields: Record<string, unknown> = { can_start: true },
) =>
  refusal(
    `deployment ${deploymentId} is not running (status ${status}) and takes no jobs until it is started again on platform.comfy.org`,
    { fields },
  )

function row(
  deploymentId: string,
  status: WorkspaceDeployment['status'],
): WorkspaceDeployment {
  return {
    deployment_id: deploymentId,
    deployment_name: 'production',
    build_name: 'Studio Build',
    release_id: 'r-1',
    status,
    can_start: status === 'stopped' || status === 'failed',
    created_at: '2026-10-01T00:00:00Z',
  }
}

function listingWith(
  status: WorkspaceDeployment['status'],
): WorkspaceDeploymentList {
  return {
    builds_visible: true,
    pick_required: false,
    picked_deployment_id: PICKED,
    items: [row(PICKED, status), row(OTHER, 'ready')],
  }
}

function statusOf(deploymentId: string) {
  return useDeploymentPickStore().deployments.find(
    (d) => d.deployment_id === deploymentId,
  )?.status
}

async function loadListing(status: WorkspaceDeployment['status']) {
  vi.spyOn(workspaceApi, 'listDeployments').mockResolvedValue(
    listingWith(status),
  )
  await useDeploymentPickStore().load()
}

describe('notRunningRefusal', () => {
  it.for<{ name: string; error: unknown; expected: unknown }>([
    {
      name: 'a stopped deployment',
      error: stoppedRefusal(),
      expected: { deploymentId: PICKED, status: 'stopped', canStart: true },
    },
    {
      name: 'a refusal that does not say whether Start brings it back',
      error: stoppedRefusal(PICKED, 'stopped', {}),
      expected: { deploymentId: PICKED, status: 'stopped', canStart: false },
    },
    {
      name: 'a failed deployment',
      error: stoppedRefusal(PICKED, 'failed', { can_start: false }),
      expected: { deploymentId: PICKED, status: 'failed', canStart: false },
    },
    {
      name: 'a status the editor does not know',
      error: stoppedRefusal(PICKED, 'unknown'),
      expected: null,
    },
    {
      name: 'another platform refusal',
      error: refusal('deployment is outside this project'),
      expected: null,
    },
    {
      name: 'a refusal that is not the platform',
      error: refusal(`deployment ${PICKED} is not running (status stopped)`, {
        type: 'QUEUE_LIMIT',
      }),
      expected: null,
    },
    {
      name: 'a refusal with another status code',
      error: refusal(`deployment ${PICKED} is not running (status stopped)`, {
        status: 429,
      }),
      expected: null,
    },
    { name: 'a network error', error: new Error('offline'), expected: null },
  ])('reads $name', ({ error, expected }) => {
    expect(notRunningRefusal(error)).toEqual(expected)
  })
})

const handle = (error: unknown) =>
  handledNotRunningDeployment(error, Date.now())

describe('handledNotRunningDeployment', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    distribution.isCloud = true
    Object.assign(useCurrentUser(), { isApiKeyLogin: computed(() => false) })
    Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-1' })
    useDeploymentPickStore().switcherMounts = 1
    vi.spyOn(workspaceApi, 'getReleaseUnsupportedPacks').mockResolvedValue({
      release_id: 'r-1',
      packs: [],
    })
  })

  it('shows the picked deployment as stopped with Start and opens Run on in place of the raw error', async () => {
    await loadListing('ready')
    const store = useDeploymentPickStore()
    const asksBefore = store.switcherOpenAsks

    expect(handle(stoppedRefusal())).toBe(true)

    expect(store.pickedDeployment).toMatchObject({
      status: 'stopped',
      can_start: true,
    })
    expect(store.switcherOpenAsks).toBe(asksBefore + 1)
  })

  it('offers no Start when the refusal does not say Start brings the deployment back', async () => {
    await loadListing('ready')

    handle(stoppedRefusal(PICKED, 'stopped', {}))

    expect(useDeploymentPickStore().pickedDeployment).toMatchObject({
      status: 'stopped',
      can_start: false,
    })
  })

  it('keeps the deployment stopped while the listing could still be cached from before the stop', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())

    vi.advanceTimersByTime(DEPLOYMENT_LISTING_CACHE_MS - 1)
    await loadListing('ready')

    expect(useDeploymentPickStore().pickedDeployment?.status).toBe('stopped')
  })

  it('trusts a ready listing asked for after the cache window', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())

    vi.advanceTimersByTime(DEPLOYMENT_LISTING_CACHE_MS)
    await loadListing('ready')

    expect(useDeploymentPickStore().pickedDeployment?.status).toBe('ready')
  })

  it('keeps the hold against a listing asked for in the same millisecond', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())

    await loadListing('ready')

    expect(useDeploymentPickStore().pickedDeployment?.status).toBe('stopped')
  })

  it('keeps the hold through a listing inside the window that shows the deployment in another status', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.advanceTimersByTime(1)

    await loadListing('stopping')

    expect(useDeploymentPickStore().pickedDeployment).toMatchObject({
      status: 'stopped',
      can_start: true,
    })
  })

  it('keeps the deployment stopped when the listing after the window fails', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.spyOn(workspaceApi, 'listDeployments').mockRejectedValue(
      new Error('offline'),
    )

    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_CACHE_MS)

    expect(statusOf(PICKED)).toBe('stopped')
  })

  it('follows a listing inside the window that shows the deployment stopped', async () => {
    await loadListing('ready')
    handle(stoppedRefusal(PICKED, 'stopping', {}))
    vi.advanceTimersByTime(1)

    await loadListing('stopped')

    expect(useDeploymentPickStore().pickedDeployment).toMatchObject({
      status: 'stopped',
      can_start: true,
    })
  })

  it('asks ingest to check the refused deployment while its hold is open', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.advanceTimersByTime(1)

    await loadListing('ready')

    expect(workspaceApi.listDeployments).toHaveBeenLastCalledWith('ws-1', {
      startedDeploymentIds: [],
      refusedDeploymentIds: [PICKED],
    })
  })

  it('starts a new window for a refusal after an earlier hold expired', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.advanceTimersByTime(DEPLOYMENT_LISTING_CACHE_MS)

    handle(stoppedRefusal())
    vi.advanceTimersByTime(1)
    await loadListing('ready')

    expect(statusOf(PICKED)).toBe('stopped')
  })

  it('reads no listing for an old workspace once the workspace changes', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    await loadListing('ready')
    handle(stoppedRefusal())
    const listDeployments = vi
      .spyOn(workspaceApi, 'listDeployments')
      .mockResolvedValue(listingWith('stopped'))

    Object.assign(useTeamWorkspaceStore(), { workspaceId: 'ws-2' })
    await nextTick()
    listDeployments.mockClear()
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_CACHE_MS)

    expect(listDeployments).not.toHaveBeenCalled()
  })

  it('shows the status Start answered until a listing shows where the deployment got to', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'queued',
    })
    vi.spyOn(workspaceApi, 'listDeployments').mockRejectedValue(
      new Error('offline'),
    )

    await useDeploymentStartStore().start(PICKED)

    expect(useDeploymentPickStore().pickedDeployment).toMatchObject({
      status: 'queued',
      can_start: false,
    })
  })

  it('shows the deployment ready once a listing inside the window says so after its Start', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'starting',
    })
    await useDeploymentStartStore().start(PICKED)
    vi.advanceTimersByTime(1)

    await loadListing('ready')

    expect(statusOf(PICKED)).toBe('ready')
  })

  it('keeps the started status against a ready listing asked for before the Start', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    let answerOldListing: (listing: WorkspaceDeploymentList) => void = () => {}
    vi.spyOn(workspaceApi, 'listDeployments').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerOldListing = resolve
        }),
    )
    const oldListing = useDeploymentPickStore().load()
    vi.advanceTimersByTime(1)
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'queued',
    })
    vi.spyOn(workspaceApi, 'listDeployments').mockRejectedValue(
      new Error('offline'),
    )
    await useDeploymentStartStore().start(PICKED)
    vi.advanceTimersByTime(1)

    answerOldListing(listingWith('ready'))
    await oldListing

    expect(statusOf(PICKED)).toBe('queued')
  })

  it('drops the hold when Start answers that the deployment is ready', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'ready',
    })

    await useDeploymentStartStore().start(PICKED)

    expect(statusOf(PICKED)).toBe('ready')
  })

  it('keeps the started status when a Run sent before the Start is refused after it', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    const runSentAt = Date.now()
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'starting',
    })
    vi.spyOn(workspaceApi, 'listDeployments').mockRejectedValue(
      new Error('offline'),
    )
    await useDeploymentStartStore().start(PICKED)

    expect(handledNotRunningDeployment(stoppedRefusal(), runSentAt)).toBe(true)

    expect(statusOf(PICKED)).toBe('starting')
  })

  it('keeps the deployment ready when a Run sent before its Start is refused once it is ready', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    const runSentAt = Date.now()
    vi.advanceTimersByTime(1)
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'ready',
    })
    await useDeploymentStartStore().start(PICKED)
    vi.advanceTimersByTime(1)
    await loadListing('ready')

    handledNotRunningDeployment(stoppedRefusal(), runSentAt)

    expect(statusOf(PICKED)).toBe('ready')
  })

  it('shows a Run sent before a refused Start as stopped once a ready listing replaced the row', async () => {
    await loadListing('ready')
    const runSentAt = Date.now()
    vi.advanceTimersByTime(1)
    vi.spyOn(workspaceApi, 'startDeployment').mockRejectedValue(
      new WorkspaceApiError('Bad request', 409),
    )
    await useDeploymentStartStore().start(PICKED)

    expect(handledNotRunningDeployment(stoppedRefusal(), runSentAt)).toBe(true)

    expect(statusOf(PICKED)).toBe('stopped')
  })

  it('shows a Run sent after a Start and refused as stopped again', async () => {
    await loadListing('ready')
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'ready',
    })
    await useDeploymentStartStore().start(PICKED)
    vi.advanceTimersByTime(1)

    handle(stoppedRefusal())

    expect(statusOf(PICKED)).toBe('stopped')
  })

  it('leaves the raw error and holds nothing when the refused deployment is not the picked one, even while the picked one is unready', async () => {
    await loadListing('starting')
    const store = useDeploymentPickStore()
    const asksBefore = store.switcherOpenAsks

    expect(handle(stoppedRefusal(OTHER))).toBe(false)
    expect(statusOf(OTHER)).toBe('ready')
    expect(store.switcherOpenAsks).toBe(asksBefore)
  })

  it('leaves the raw error and holds nothing when Run on is not on screen', async () => {
    await loadListing('ready')
    useDeploymentPickStore().switcherMounts = 0

    expect(handle(stoppedRefusal())).toBe(false)
    expect(statusOf(PICKED)).toBe('ready')
  })

  it('keeps a starting hold when a listing asked for before the Start lands showing the deployment stopped', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    const store = useDeploymentPickStore()
    let answerEarlier: (listing: WorkspaceDeploymentList) => void = () => {}
    vi.spyOn(workspaceApi, 'listDeployments').mockReturnValueOnce(
      new Promise((resolve) => {
        answerEarlier = resolve
      }),
    )
    const earlier = store.load()
    vi.advanceTimersByTime(1)
    store.holdStatus(PICKED, { status: 'starting', canStart: false })

    answerEarlier(listingWith('stopped'))
    await earlier

    expect(statusOf(PICKED)).toBe('starting')
  })

  it('keeps the window of the original refusal when a Start re-holds the deployment as starting', async () => {
    await loadListing('ready')
    handle(stoppedRefusal())
    vi.advanceTimersByTime(DEPLOYMENT_LISTING_CACHE_MS / 2)
    vi.spyOn(workspaceApi, 'startDeployment').mockResolvedValue({
      deployment_id: PICKED,
      status: 'queued',
    })
    await useDeploymentStartStore().start(PICKED)

    vi.advanceTimersByTime(DEPLOYMENT_LISTING_CACHE_MS / 2)
    await loadListing('ready')

    expect(statusOf(PICKED)).toBe('ready')
  })

  it('reads the listing again once the cache window has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    await loadListing('ready')
    handle(stoppedRefusal())
    const listDeployments = vi
      .spyOn(workspaceApi, 'listDeployments')
      .mockResolvedValue(listingWith('stopped'))

    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_CACHE_MS)

    expect(listDeployments).toHaveBeenCalled()
    expect(statusOf(PICKED)).toBe('stopped')
  })

  it('does nothing outside Cloud', async () => {
    await loadListing('ready')
    distribution.isCloud = false

    expect(handle(stoppedRefusal())).toBe(false)
    expect(useDeploymentPickStore().pickedDeployment?.status).toBe('ready')
  })
})
