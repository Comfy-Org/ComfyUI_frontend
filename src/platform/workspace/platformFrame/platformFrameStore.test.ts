import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { getActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import type { EffectScope } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useBuildStarterCredit } from '@/composables/useBuildStarterCredit'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { i18n } from '@/i18n'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { DEPLOYMENT_LISTING_BACKSTOP_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import {
  loadedEvent,
  reduceDeploymentPick,
} from '@/platform/workspace/deploymentPickState'
import { captureOpenWorkflow } from '@/platform/workspace/platformWorkflowHandoff'
import { showUnsavedWorkDialog } from '@/platform/workspace/showUnsavedWorkDialog'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'
import { useReleaseNoticeStore } from '@/platform/workspace/stores/releaseNoticeStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

import {
  KEPT_BUILD_KEY,
  KEPT_BUILD_MAX_AGE_MS,
  keepResolvedForBrowser,
} from './platformFrameBuild'
import {
  PLATFORM_FRAME_FINISH_GRACE_MS,
  PLATFORM_FRAME_RESUME_CHECK_MS,
  PLATFORM_FRAME_SIGN_IN_RETRY_MS,
  PLATFORM_FRAME_UNANSWERED_MS,
  usePlatformFrameStore,
} from './platformFrameStore'
import type { PlatformFrameRequest } from './platformFrameUrl'
import { NEW_DEPLOYMENT_FOR_WORKFLOW } from './platformFrameWaysIn'

const env = vi.hoisted(() => ({
  cloud: true,
  platformBase: 'https://platform.comfy.org',
}))

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return env.cloud
  },
}))
vi.mock(import('@/config/comfyApi'), () => ({
  getComfyPlatformBaseUrl: () => env.platformBase,
}))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/workspace/showUnsavedWorkDialog'))
vi.mock(import('@/platform/workspace/platformWorkflowHandoff'), () => ({
  captureOpenWorkflow: vi.fn(() => ({
    filename: 'portrait.json',
    workflow: { nodes: [{ type: 'KSampler' }] },
  })),
}))

const PLATFORM = 'https://platform.comfy.org'

function framedWindow() {
  const postMessage = vi.fn()
  return { frame: fromPartial<Window>({ postMessage }), postMessage }
}

function receive(data: unknown, source: Window) {
  window.dispatchEvent(
    new MessageEvent('message', { data, origin: PLATFORM, source }),
  )
}

function query(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams)
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  i18n.global.locale.value = 'en'
  env.cloud = true
  env.platformBase = PLATFORM
  Object.assign(useFeatureFlags().flags, {
    customDeploymentsEditorEnabled: true,
  })
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
  const authStore = useAuthStore()
  authStore.currentUser = fromPartial<User>({ uid: 'uid-ana' })
  vi.spyOn(authStore, 'getIdToken').mockResolvedValue('aaa.bbb.ccc')
})

afterEach(() => {
  usePlatformFrameStore().close()
})

function buildFailedEvents() {
  return vi
    .mocked(useTelemetry()!.trackCustomDeploymentEvent)
    .mock.calls.flatMap(([event]) =>
      event.name === 'platform:editor_build_failed' ? [event.properties] : [],
    )
}

describe('usePlatformFrameStore', () => {
  it.for([
    {
      label: 'the flag is off',
      setUp: () =>
        Object.assign(useFeatureFlags().flags, {
          customDeploymentsEditorEnabled: false,
        }),
    },
    {
      label: 'the editor is not Comfy Cloud',
      setUp: () => {
        env.cloud = false
      },
    },
    {
      label: 'the Platform address is not a web address',
      setUp: () => {
        env.platformBase = 'javascript:alert(1)'
      },
    },
  ])('opens nothing when $label', ({ setUp }) => {
    setUp()
    const store = usePlatformFrameStore()

    expect(store.isAvailable()).toBe(false)
    expect(store.open({ step: 'new' }, 'extensions')).toBe(false)
    expect(store.session).toBeNull()
  })

  it.for<{ request: PlatformFrameRequest; params: Record<string, string> }>([
    {
      request: { step: 'new', startAtNodes: true },
      params: { step: 'new', start: 'nodes' },
    },
    {
      request: { step: 'new', handsOverWorkflow: true },
      params: { step: 'new', canvas: 'workflow' },
    },
    {
      request: { step: 'nodes', deploymentId: 'dep-1' },
      params: { step: 'nodes', deployment: 'dep-1' },
    },
    {
      request: { step: 'update', deploymentId: 'dep-1' },
      params: { step: 'update', deployment: 'dep-1' },
    },
    {
      request: { step: 'models', deploymentId: 'dep-1', startAtNodes: true },
      params: { step: 'models', deployment: 'dep-1' },
    },
  ])(
    'frames Platform at step=$request.step with the right address (case %$)',
    ({ request, params }) => {
      const store = usePlatformFrameStore()

      expect(store.open(request, 'extensions')).toBe(true)

      const url = store.session?.url ?? ''
      expect(url.startsWith(`${PLATFORM}/embed/custom-deployment?`)).toBe(true)
      expect(query(url)).toEqual({
        ...params,
        workspace: 'ws-1',
        locale: 'en',
        parent: window.location.origin,
      })
      expect(store.session?.platformOrigin).toBe(PLATFORM)
    },
  )

  it('hands over the open workflow only when the way in asks for it', () => {
    const store = usePlatformFrameStore()

    store.open({ step: 'new', startAtNodes: true }, 'extensions')
    expect(store.session?.workflow).toBeNull()

    store.open({ step: 'new', handsOverWorkflow: true }, 'extensions')
    expect(store.session?.workflow).toEqual({
      filename: 'portrait.json',
      workflow: { nodes: [{ type: 'KSampler' }] },
    })
    expect(captureOpenWorkflow).toHaveBeenCalledOnce()
  })

  it('hands the open workflow to import from Extensions', async () => {
    const store = usePlatformFrameStore()
    const { frame, postMessage } = framedWindow()

    store.open(NEW_DEPLOYMENT_FOR_WORKFLOW, 'extensions')
    store.attach(frame)
    receive({ type: 'ready', signedIn: true, userId: 'uid-ana' }, frame)

    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'new',
      canvas: 'workflow',
    })
    await vi.waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        {
          type: 'workflow',
          nonce: store.session?.nonce,
          filename: 'portrait.json',
          workflow: { nodes: [{ type: 'KSampler' }] },
        },
        PLATFORM,
      ),
    )
  })

  it.for([
    'overview_dialog',
    'workflow_dialog',
    'issues_toast',
    'errors_panel',
    'run_button',
  ] as const)('leaves an empty workflow out of import from %s', (entry) => {
    vi.mocked(captureOpenWorkflow).mockReturnValueOnce({
      filename: 'empty.json',
      workflow: { nodes: [] },
    })
    const store = usePlatformFrameStore()
    store.open(NEW_DEPLOYMENT_FOR_WORKFLOW, entry)

    const params = query(store.session?.url ?? '')
    expect(params).toMatchObject({ step: 'new', canvas: 'empty' })
    expect(params).not.toHaveProperty('start')
    expect(store.session?.workflow).toBeNull()
  })

  it('gives each session a fresh nonce Platform accepts', () => {
    const store = usePlatformFrameStore()

    store.open({ step: 'new' }, 'extensions')
    const first = store.session?.nonce
    store.open({ step: 'new' }, 'extensions')
    const second = store.session?.nonce

    expect(first).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
    expect(second).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
    expect(second).not.toBe(first)
  })

  it('offers Platform in its own tab when the page does not answer within 10 s', () => {
    vi.useFakeTimers()
    const store = usePlatformFrameStore()
    store.open({ step: 'new' }, 'extensions')

    vi.advanceTimersByTime(PLATFORM_FRAME_UNANSWERED_MS - 1)
    expect(store.isUnanswered).toBe(false)

    vi.advanceTimersByTime(1)
    expect(store.isUnanswered).toBe(true)
  })

  it('keeps the height the page asks for until the frame closes', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)

    receive({ type: 'content-height', height: 304 }, frame)
    expect(store.contentHeight).toBe(304)

    store.dismiss()
    expect(store.contentHeight).toBeNull()
  })

  it('forgets the asked height when the frame loads a new page', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)
    receive({ type: 'content-height', height: 304 }, frame)

    receive({ type: 'ready', signedIn: true, userId: 'uid-ben' }, frame)

    expect(store.contentHeight).toBeNull()
  })

  it('forgets the step Platform moved to when the frame loads a new page', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)
    receive({ type: 'step-shown', step: 'models' }, frame)
    expect(store.session?.shownStep).toBe('models')

    receive({ type: 'ready', signedIn: true, userId: 'uid-ben' }, frame)

    expect(store.session?.shownStep).toBeUndefined()
  })

  it('forgets the pre-install height once Platform moves to the models step', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)
    receive({ type: 'content-height', height: 304 }, frame)

    receive({ type: 'step-shown', step: 'models' }, frame)

    expect(store.contentHeight).toBeNull()
  })

  it('keeps the height the review step asks for until Platform clears it', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)

    receive({ type: 'content-height', height: 786 }, frame)
    expect(store.contentHeight).toBe(786)

    receive({ type: 'content-height', height: null }, frame)
    expect(store.contentHeight).toBeNull()
  })

  it('keeps the limit screen shown until Platform says it went', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'extensions')
    store.attach(frame)

    receive({ type: 'limit-shown', shown: true }, frame)
    expect(store.isLimitShown).toBe(true)

    receive({ type: 'limit-shown', shown: false }, frame)
    expect(store.isLimitShown).toBe(false)
  })

  it('forgets the limit screen when the frame loads a new page', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'extensions')
    store.attach(frame)
    receive({ type: 'limit-shown', shown: true }, frame)

    receive({ type: 'ready', signedIn: true, userId: 'uid-ben' }, frame)

    expect(store.isLimitShown).toBe(false)
  })

  it('keeps the height Platform sent whichever of the two messages comes first', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'extensions')
    store.attach(frame)

    receive({ type: 'content-height', height: 546 }, frame)
    receive({ type: 'limit-shown', shown: true }, frame)
    expect(store.contentHeight).toBe(546)

    receive({ type: 'content-height', height: 786 }, frame)
    receive({ type: 'limit-shown', shown: false }, frame)
    expect(store.contentHeight).toBe(786)
  })

  it('forgets the limit screen once pre-install moves to the models step', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)
    receive({ type: 'limit-shown', shown: true }, frame)

    receive({ type: 'step-shown', step: 'models' }, frame)

    expect(store.isLimitShown).toBe(false)
  })

  it('forgets the limit screen when the frame closes', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'extensions')
    store.attach(frame)
    receive({ type: 'limit-shown', shown: true }, frame)

    store.dismiss()

    expect(store.isLimitShown).toBe(false)
  })

  it('takes a shown step only on the pre-install screen', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'models', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)

    receive({ type: 'step-shown', step: 'models' }, frame)

    expect(store.session?.shownStep).toBeUndefined()
  })

  it('keeps the frame without the fallback once the page says it is ready', async () => {
    vi.useFakeTimers()
    const store = usePlatformFrameStore()
    const { frame, postMessage } = framedWindow()
    store.open({ step: 'new', handsOverWorkflow: true }, 'extensions')
    store.attach(frame)

    receive({ type: 'ready', signedIn: false }, frame)
    await vi.runAllTimersAsync()

    expect(store.isUnanswered).toBe(false)
    expect(postMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'sign-in-token',
      'workflow',
    ])
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'sign-in-token', token: 'aaa.bbb.ccc' },
      PLATFORM,
    )
  })

  it('offers Platform in its own tab instead of the workflow when the frame cannot be signed in as the editor user', async () => {
    vi.useFakeTimers()
    vi.spyOn(useAuthStore(), 'getIdToken').mockResolvedValue(undefined)
    const store = usePlatformFrameStore()
    const { frame, postMessage } = framedWindow()
    store.open({ step: 'new', handsOverWorkflow: true }, 'extensions')
    store.attach(frame)

    receive({ type: 'ready', signedIn: true, userId: 'uid-ben' }, frame)
    await vi.runAllTimersAsync()

    expect(store.isUnanswered).toBe(true)
    expect(postMessage).not.toHaveBeenCalled()
  })

  it('takes the fallback away once a later ready signs the frame in', async () => {
    vi.useFakeTimers()
    vi.spyOn(useAuthStore(), 'getIdToken')
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue('aaa.bbb.ccc')
    const store = usePlatformFrameStore()
    const { frame, postMessage } = framedWindow()
    store.open({ step: 'new', handsOverWorkflow: true }, 'extensions')
    store.attach(frame)

    receive({ type: 'ready', signedIn: true, userId: 'uid-ben' }, frame)
    await vi.runAllTimersAsync()
    receive({ type: 'ready', signedIn: true, userId: 'uid-ben' }, frame)
    await vi.runAllTimersAsync()

    expect(store.isUnanswered).toBe(false)
    expect(postMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'sign-in-token',
      'workflow',
    ])
  })

  describe('when the editor is signed in by its web session only', () => {
    beforeEach(() => {
      Object.assign(useAuthStore(), {
        currentUser: null,
        sessionUser: { id: 'user-ana', email: 'ana@example.com' },
      })
    })

    it('loads the page once more after it says signed out', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')
      store.attach(frame)
      const first = store.session

      receive({ type: 'ready', signedIn: false }, frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS - 1)
      expect(store.session?.id).toBe(first?.id)

      vi.advanceTimersByTime(1)
      expect(store.session?.id).not.toBe(first?.id)
      expect(store.session?.url).toBe(first?.url)
      expect(store.session?.request).toEqual(first?.request)
    })

    it('does not load it a third time', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const first = framedWindow()
      store.open({ step: 'new' }, 'extensions')
      store.attach(first.frame)
      receive({ type: 'ready', signedIn: false }, first.frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)
      const second = store.session

      const reloaded = framedWindow()
      store.attach(reloaded.frame)
      receive({ type: 'ready', signedIn: false }, reloaded.frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS * 5)

      expect(store.session?.id).toBe(second?.id)
    })

    it('forgets the height the first page asked for', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
      store.attach(frame)
      receive({ type: 'content-height', height: 304 }, frame)

      receive({ type: 'ready', signedIn: false }, frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)

      expect(store.contentHeight).toBeNull()
    })

    it('forgets that the first page was signed out', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
      store.attach(frame)

      receive({ type: 'ready', signedIn: false }, frame)
      expect(store.isSignedOut).toBe(true)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)

      expect(store.isSignedOut).toBe(false)
    })

    it('waits for the reloaded page to answer', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'new' }, 'extensions')
      store.attach(frame)
      receive({ type: 'ready', signedIn: false }, frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)

      vi.advanceTimersByTime(PLATFORM_FRAME_UNANSWERED_MS)
      expect(store.isUnanswered).toBe(true)
    })

    it('reloads nothing once the dialog is closed', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'new' }, 'extensions')
      store.attach(frame)
      receive({ type: 'ready', signedIn: false }, frame)
      store.close()

      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)
      expect(store.session).toBeNull()
    })

    it('reloads nothing when the page is signed in', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'new' }, 'extensions')
      store.attach(frame)
      const first = store.session

      receive({ type: 'ready', signedIn: true, userId: 'uid-ana' }, frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)
      expect(store.session?.id).toBe(first?.id)
    })

    it('keeps the page when it signs in before the reload', () => {
      vi.useFakeTimers()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'new' }, 'extensions')
      store.attach(frame)
      const first = store.session

      receive({ type: 'ready', signedIn: false }, frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS - 1)
      receive({ type: 'ready', signedIn: true, userId: 'uid-ana' }, frame)
      vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)

      expect(store.session?.id).toBe(first?.id)
    })
  })

  it('does not reload the page when the editor has a Firebase user', () => {
    vi.useFakeTimers()
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'extensions')
    store.attach(frame)
    const first = store.session

    receive({ type: 'ready', signedIn: false }, frame)
    vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)
    expect(store.session?.id).toBe(first?.id)
  })

  it('stops listening to the old frame once closed', async () => {
    const store = usePlatformFrameStore()
    const { frame, postMessage } = framedWindow()
    store.open({ step: 'new', handsOverWorkflow: true }, 'extensions')
    store.attach(frame)
    store.close()

    receive({ type: 'ready', signedIn: false }, frame)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(postMessage).not.toHaveBeenCalled()
  })
})

type Deployment = Parameters<typeof loadedEvent>[0]['items'][number]

const RUNNING: Deployment = {
  deployment_id: 'dep-1',
  release_id: 'r-1',
  build_id: 'b-1',
  build_name: 'portrait-upscale',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-10-01T00:00:00Z',
}

const VERSION_PAGE = `${PLATFORM}/profile/builds/b-1/releases/r-2?workspace=ws-1`

function listing(items: Deployment[]) {
  return reduceDeploymentPick(
    { phase: 'idle' },
    loadedEvent({ builds_visible: true, items, pick_required: false }),
  )
}

describe('following a build after the dialog closes', () => {
  const started = {
    type: 'build-started',
    kind: 'update',
    buildId: 'b-1',
    releaseId: 'r-2',
    version: 2,
    deploymentId: 'dep-1',
    deploymentName: 'portrait-upscale',
  }

  function startBuild() {
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')
    store.attach(frame)
    receive(started, frame)
    return { store, frame, load }
  }

  describe('when the build adds models', () => {
    function startModelBuild() {
      const pickStore = useDeploymentPickStore()
      pickStore.state = listing([RUNNING])
      vi.spyOn(pickStore, 'load').mockResolvedValue()
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
      store.attach(frame)
      receive(
        {
          ...started,
          models: ['juggernaut.safetensors', 'detail.safetensors'],
        },
        frame,
      )
      return { store, frame }
    }

    function rows() {
      return useAssetDownloadStore().downloadList.map((row) => ({
        name: row.assetName,
        status: row.status,
        step: row.buildStep,
      }))
    }

    it('lists them in the import toast instead of the build notice', () => {
      startModelBuild()

      expect(toastTitles()).toEqual([])
      expect(rows()).toEqual([
        {
          name: 'juggernaut.safetensors',
          status: 'running',
          step: { kind: 'building' },
        },
        {
          name: 'detail.safetensors',
          status: 'running',
          step: { kind: 'building' },
        },
      ])
    })

    it('moves the rows through building and deploying, then leaves ready to the ready toast', () => {
      const { frame } = startModelBuild()

      receive(
        {
          type: 'build-progress',
          releaseId: 'r-2',
          step: 4,
          of: 6,
          label: 'Hash',
        },
        frame,
      )
      expect(rows()[0].step).toEqual({ kind: 'building', step: 4, of: 6 })

      receive(
        { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' },
        frame,
      )
      expect(rows()[0].step).toEqual({ kind: 'deploying' })

      receive(
        { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
        frame,
      )
      expect(rows()).toEqual([])
      expect(toastTitles()).toEqual(['portrait-upscale now runs v2.'])
    })

    it('marks the rows failed with the reason when the build fails', () => {
      const { frame } = startModelBuild()

      receive(
        { type: 'build-failed', releaseId: 'r-2', reason: 'Link refused' },
        frame,
      )

      expect(
        useAssetDownloadStore().downloadList.map((row) => [
          row.status,
          row.error,
        ]),
      ).toEqual([
        ['failed', 'Link refused'],
        ['failed', 'Link refused'],
      ])
    })

    it('takes the failed rows away when the release is ready after a failure', () => {
      const { frame } = startModelBuild()

      receive(
        {
          type: 'deploy-failed',
          releaseId: 'r-2',
          deploymentId: 'dep-1',
          reason: 'Timed out',
        },
        frame,
      )
      expect(rows().map((row) => row.status)).toEqual(['failed', 'failed'])

      receive(
        { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
        frame,
      )

      expect(rows()).toEqual([])
      expect(toastTitles()).toEqual(['portrait-upscale now runs v2.'])
    })

    it('keeps the rows failed when progress arrives after a failure', () => {
      const { frame } = startModelBuild()

      receive(
        { type: 'build-failed', releaseId: 'r-2', reason: 'Link refused' },
        frame,
      )
      receive(
        {
          type: 'build-progress',
          releaseId: 'r-2',
          step: 5,
          of: 6,
          label: 'Hash',
        },
        frame,
      )

      expect(rows().map((row) => row.status)).toEqual(['failed', 'failed'])
    })

    it('keeps the rows deploying when late build progress arrives', () => {
      const { frame } = startModelBuild()

      receive(
        { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' },
        frame,
      )
      receive(
        {
          type: 'build-progress',
          releaseId: 'r-2',
          step: 6,
          of: 6,
          label: 'Hash',
        },
        frame,
      )

      expect(rows()[0].step).toEqual({ kind: 'deploying' })
    })

    it('takes failed rows away when the same release starts again without models', () => {
      const { frame } = startModelBuild()
      receive(
        { type: 'build-failed', releaseId: 'r-2', reason: 'Link refused' },
        frame,
      )

      receive(started, frame)
      receive(
        { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
        frame,
      )

      expect(rows()).toEqual([])
    })

    it('takes failed rows away when the same release starts again after the frame was closed', () => {
      const { store, frame } = startModelBuild()
      receive(
        { type: 'build-failed', releaseId: 'r-2', reason: 'Link refused' },
        frame,
      )
      store.close()
      expect(rows().map((row) => row.status)).toEqual(['failed', 'failed'])

      store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
      const { frame: reopened } = framedWindow()
      store.attach(reopened)
      receive(started, reopened)

      expect(rows()).toEqual([])
    })

    it('clears the rows, finished or not, when the account changes', () => {
      const { frame } = startModelBuild()
      receive(
        { type: 'build-failed', releaseId: 'r-2', reason: 'Link refused' },
        frame,
      )

      replaceAccount()

      expect(rows()).toEqual([])
    })

    it('takes the rows away when the build starts again without models', () => {
      const { frame } = startModelBuild()

      receive(started, frame)

      expect(rows()).toEqual([])
      expect(toastTitles()).toEqual(['Building portrait-upscale'])
    })

    it('ignores news of another release', () => {
      const { frame } = startModelBuild()

      receive(
        { type: 'build-failed', releaseId: 'r-other', reason: 'x' },
        frame,
      )

      expect(rows().map((row) => row.status)).toEqual(['running', 'running'])
    })

    it('takes the unfinished rows away when the followed build is dropped', () => {
      const { store } = startModelBuild()

      store.close()

      expect(rows()).toEqual([])
    })
  })

  it('keeps the last asked height until the progress posts its own', () => {
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)
    receive({ type: 'content-height', height: 304 }, frame)

    receive(started, frame)
    expect(store.contentHeight).toBe(304)

    receive({ type: 'content-height', height: 276 }, frame)
    expect(store.contentHeight).toBe(276)
  })

  function toastTitles(): string[] {
    return useToast().toasts.map((toast) => toast.title)
  }

  it('keeps the same frame loaded and open on the progress once the build starts', () => {
    const { store } = startBuild()

    expect(store.session).not.toBeNull()
    expect(store.isHidden).toBe(false)
    expect(store.followsBuild).toBe(true)
    expect(store.build).toMatchObject({
      deploymentId: 'dep-1',
      releaseId: 'r-2',
      previousReleaseId: 'r-1',
      previousVersion: 1,
      stage: 'building',
    })
    expect(toastTitles()).toEqual(['Building portrait-upscale'])
  })

  describe('starter credit', () => {
    const offer = {
      workspace_id: 'ws-1',
      offer_ref: 'offer',
      scope: 'dev_platform',
      state: 'active',
      amount_cents: 1000,
      remaining_cents: 1000,
      expires_at: '2099-01-16T12:00:00Z',
    }

    function credit(over: Record<string, unknown> = {}) {
      return {
        type: 'starter-credit',
        releaseId: 'r-2',
        offer: { ...offer, ...over },
      }
    }

    function shown() {
      return vi
        .mocked(useDialogStore().showDialog)
        .mock.calls.map(([dialog]) => dialog)
    }

    let scope: EffectScope

    beforeEach(() => {
      vi.spyOn(useDialogStore(), 'showDialog').mockReturnValue(fromPartial({}))
      scope = effectScope()
      scope.run(useBuildStarterCredit)
    })

    afterEach(() => scope.stop())

    it('says the credit was received once, and leaves the build alone', () => {
      const { store, frame } = startBuild()

      receive(credit(), frame)

      expect(shown()).toEqual([
        expect.objectContaining({
          key: 'starter-credit-received',
          props: expect.objectContaining({
            notice: expect.objectContaining({
              offer,
              message: 'build_confirmation',
            }),
          }),
        }),
      ])
      expect(store.build?.stage).toBe('building')
      expect(store.isHidden).toBe(false)

      shown()[0].dialogComponentProps?.onClose?.()
      receive(credit(), frame)

      expect(shown()).toHaveLength(1)
    })

    it('says it again when the owner changed before anyone read it', () => {
      const { frame } = startBuild()
      receive(credit(), frame)
      const [dialog] = shown()
      const team = useTeamWorkspaceStore()
      const workspace = team.activeWorkspaceId

      Object.assign(team, { activeWorkspaceId: 'ws-2' })
      dialog.dialogComponentProps?.onClose?.()
      Object.assign(team, { activeWorkspaceId: workspace })
      const next = startBuild()
      receive(credit(), next.frame)

      expect(shown()).toHaveLength(2)
    })

    it('waits for the refusal before saying a build was not deployed', () => {
      const { store, frame } = startBuild()

      receive(credit({ state: 'exhausted', remaining_cents: 0 }), frame)

      expect(shown()).toEqual([])
      expect(store.build?.stage).toBe('building')
      expect(toastTitles()).toEqual(['Building portrait-upscale'])
    })

    it.for(['expired', 'exhausted'])(
      'replaces the refused deployment with the %s credit dialog',
      (state) => {
        const { store, frame } = startBuild()
        receive(
          {
            type: 'deploy-failed',
            releaseId: 'r-2',
            deploymentId: 'dep-1',
            reason: 'Payment required',
          },
          frame,
        )
        expect(toastTitles()).toHaveLength(1)

        receive(credit({ state, remaining_cents: 0 }), frame)

        expect(shown()).toEqual([
          expect.objectContaining({
            key: 'deployment-run-payment',
            props: expect.objectContaining({
              deploymentName: 'portrait-upscale',
              notice: expect.objectContaining({
                message: 'deploy_payment',
                reason: state,
              }),
            }),
          }),
        ])
        expect(toastTitles()).toEqual([])
        expect(store.isShown).toBe(false)
      },
    )

    it('names a refused build the way its failure toast does', () => {
      const store = usePlatformFrameStore()
      const { frame } = framedWindow()
      store.open({ step: 'new', canvas: 'empty' }, 'run_on_row')
      store.attach(frame)
      receive(
        { ...started, kind: 'new', buildName: 'My build', deploymentName: '' },
        frame,
      )
      receive(
        {
          type: 'deploy-failed',
          releaseId: 'r-2',
          deploymentId: 'dep-1',
          reason: 'Payment required',
        },
        frame,
      )

      receive(credit({ state: 'exhausted', remaining_cents: 0 }), frame)

      expect(shown()).toEqual([
        expect.objectContaining({
          props: expect.objectContaining({ deploymentName: 'My build' }),
        }),
      ])
    })

    it('ignores credit for another workspace or another build', () => {
      const { frame } = startBuild()

      receive(credit({ workspace_id: 'ws-2' }), frame)
      receive(
        {
          ...credit({ state: 'exhausted', remaining_cents: 0 }),
          releaseId: 'r-9',
        },
        frame,
      )

      expect(shown()).toEqual([])
    })
  })

  it('hides the frame and keeps following when Platform says Keep working', () => {
    const { store, frame } = startBuild()

    receive({ type: 'dismiss' }, frame)

    expect(store.isHidden).toBe(true)
    expect(store.session).not.toBeNull()
    expect(store.followsBuild).toBe(true)
    expect(toastTitles()).toEqual(['Building portrait-upscale'])
  })

  it('counts one exit when the frame reloads for sign-in after the build starts', () => {
    vi.useFakeTimers()
    Object.assign(useAuthStore(), {
      currentUser: null,
      sessionUser: { id: 'user-ana', email: 'ana@example.com' },
    })
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', canvas: 'empty' }, 'run_on_row')
    store.attach(frame)
    const first = store.session?.id
    receive({ ...started, kind: 'new' }, frame)
    receive({ type: 'ready', signedIn: false }, frame)
    vi.advanceTimersByTime(PLATFORM_FRAME_SIGN_IN_RETRY_MS)
    expect(store.session?.id).not.toBe(first)
    store.reportBuilderExit('close_button')

    expect(
      funnelEvents().filter(
        (event) => event.name === 'platform:editor_deploy_exited',
      ),
    ).toEqual([
      {
        name: 'platform:editor_deploy_exited',
        properties: expect.objectContaining({ reason: 'build_started' }),
      },
    ])
  })

  it('returns to the canvas from the new build in Run on', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', canvas: 'empty' }, 'run_on_row')
    store.attach(frame)
    receive(
      {
        type: 'builder-state',
        sessionId: 'e4acdb3b-43b1-4671-8ce4-f6917042fad5',
        compatibility: 'empty',
        guidance: 'empty',
        acted: true,
        continued: false,
      },
      frame,
    )

    receive({ type: 'dismiss' }, frame)

    expect(store.session).toBeNull()
    expect(funnelEvents()).toContainEqual({
      name: 'platform:editor_deploy_exited',
      properties: expect.objectContaining({
        reason: 'back_to_cloud',
        entry: 'run_on_row',
        cloud_compatibility: 'empty',
        guidance_shown: 'empty',
        continued: false,
      }),
    })
  })

  it('closes a frame that follows no build when Platform reports Escape', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'errors_panel')
    store.attach(frame)

    receive({ type: 'escape' }, frame)

    expect(store.session).toBeNull()
  })

  it('hides the frame and keeps following its build when Platform reports Escape', () => {
    const { store, frame } = startBuild()

    receive({ type: 'escape' }, frame)

    expect(store.isHidden).toBe(true)
    expect(store.followsBuild).toBe(true)
  })

  it('reports the exit as dismissed when Platform reports Escape', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', canvas: 'empty' }, 'run_on_row')
    store.attach(frame)

    receive({ type: 'escape' }, frame)

    expect(store.session).toBeNull()
    expect(funnelEvents()).toContainEqual({
      name: 'platform:editor_deploy_exited',
      properties: expect.objectContaining({
        reason: 'dismissed',
        entry: 'run_on_row',
      }),
    })
  })

  it('ignores Keep working from an update that follows no build', () => {
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(frame)

    receive({ type: 'dismiss' }, frame)

    expect(store.session).not.toBeNull()
    expect(store.isHidden).toBe(false)
  })

  it('follows progress, then deploying, for its own release only', () => {
    const { store, frame } = startBuild()

    receive(
      {
        type: 'build-progress',
        releaseId: 'r-2',
        step: 3,
        of: 5,
        label: 'Installing',
      },
      frame,
    )
    receive(
      {
        type: 'deploy-sent',
        releaseId: 'r-other',
        deploymentId: 'dep-1',
      },
      frame,
    )
    expect(store.build).toMatchObject({
      stage: 'building',
      progress: { step: 3, of: 5 },
    })

    receive(
      { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' },
      frame,
    )
    expect(store.build?.stage).toBe('deploying')
  })

  it('takes no ready news of another deployment on the same release', () => {
    const { store, frame } = startBuild()

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-2', releaseId: 'r-2' },
      frame,
    )

    expect(toastTitles()).toEqual(['Building portrait-upscale'])
    expect(store.build?.stage).toBe('building')
    expect(store.session).not.toBeNull()
  })

  it('says the new version is running once, re-reads the listing and lets the frame go', () => {
    const { store, frame, load } = startBuild()
    load.mockClear()

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )
    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )

    expect(toastTitles()).toEqual(['portrait-upscale now runs v2.'])
    expect(load).toHaveBeenCalledOnce()
    expect(store.session).toBeNull()
    expect(store.build).toBeNull()
  })

  it.for([
    {
      failed: 'build-failed',
      page: VERSION_PAGE,
      title: 'Nothing changed: portrait-upscale still runs v1.',
    },
    {
      failed: 'deploy-failed',
      page: `${VERSION_PAGE}#deployments`,
      title: "portrait-upscale didn't finish updating to v2.",
    },
  ])(
    'on $failed, says what happened and View details opens the version on Platform',
    ({ failed, page, title }) => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      const { store, frame } = startBuild()

      receive(
        {
          type: failed,
          releaseId: 'r-2',
          deploymentId: 'dep-1',
          reason: 'pip install failed',
        },
        frame,
      )

      const [toast] = useToast().toasts
      expect(useToast().toasts).toHaveLength(1)
      expect(toast).toMatchObject({ kind: 'error', title })
      toast.actions[0].onClick()
      expect(open).toHaveBeenCalledWith(page, '_blank', 'noopener,noreferrer')
      expect(store.build?.stage).toBe('failed')
      expect(sessionStorage.getItem(KEPT_BUILD_KEY)).toBeNull()
    },
  )

  it.for([
    {
      failed: 'build-failed',
      errorType: 'error_building_custom_deployment',
      step: 'build',
    },
    {
      failed: 'deploy-failed',
      errorType: 'error_deploying_custom_deployment',
      step: 'deploy',
    },
  ])('reports a $failed once to telemetry', ({ failed, errorType, step }) => {
    const { frame } = startBuild()
    const failure = {
      type: failed,
      releaseId: 'r-2',
      deploymentId: 'dep-1',
      reason: 'pip install failed',
    }

    receive(failure, frame)
    receive(failure, frame)

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('pip install failed'),
      expect.objectContaining({ errorType, surface: 'workspace' }),
    )
    expect(buildFailedEvents()).toEqual([
      expect.objectContaining({ failed: step, release_id: 'r-2' }),
    ])
  })

  it('reports a failure again when the same release starts again and fails', () => {
    const { frame } = startBuild()
    const failure = {
      type: 'build-failed',
      releaseId: 'r-2',
      reason: 'pip install failed',
    }

    receive(failure, frame)
    receive({ ...started, buildId: 'b-2' }, frame)
    receive(failure, frame)

    expect(buildFailedEvents()).toEqual([
      expect.objectContaining({ build_id: 'b-1', failed: 'build' }),
      expect.objectContaining({ build_id: 'b-2', failed: 'build' }),
    ])
  })

  it('reports a failure for each release of the same build', () => {
    const { frame } = startBuild()

    receive(
      { type: 'build-failed', releaseId: 'r-2', reason: 'pip install failed' },
      frame,
    )
    receive({ ...started, releaseId: 'r-3' }, frame)
    receive(
      { type: 'build-failed', releaseId: 'r-3', reason: 'pip install failed' },
      frame,
    )

    expect(buildFailedEvents()).toEqual([
      expect.objectContaining({ build_id: 'b-1', release_id: 'r-2' }),
      expect.objectContaining({ build_id: 'b-1', release_id: 'r-3' }),
    ])
  })

  it('reports a failure once when its start is replayed after another build started', () => {
    const { frame } = startBuild()
    const failure = {
      type: 'build-failed',
      releaseId: 'r-2',
      reason: 'pip install failed',
    }

    receive(failure, frame)
    receive({ ...started, buildId: 'b-3', releaseId: 'r-3' }, frame)
    receive(started, frame)
    receive(failure, frame)

    expect(buildFailedEvents()).toEqual([
      expect.objectContaining({ build_id: 'b-1', release_id: 'r-2' }),
    ])
  })

  it('reports a failure once when the same build start is replayed after it', () => {
    const { frame } = startBuild()
    const failure = {
      type: 'build-failed',
      releaseId: 'r-2',
      reason: 'pip install failed',
    }

    receive(failure, frame)
    receive(started, frame)
    receive(failure, frame)

    expect(buildFailedEvents()).toEqual([
      expect.objectContaining({ build_id: 'b-1', failed: 'build' }),
    ])
  })

  it('offers Reload and Later when the editor runs on the updated deployment', () => {
    const { frame } = startBuild()
    Object.assign(useDeploymentPickStore(), { bootDeployment: RUNNING })

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )

    const [toast] = useToast().toasts
    expect(toast.title).toBe(
      'portrait-upscale now runs v2. Reload to use its nodes.',
    )
    expect(toast.actions.map((action) => action.label)).toEqual([
      'Reload',
      'Later',
    ])
  })

  it('asks to save unsaved work before Reload in words that name a reload', async () => {
    const { frame } = startBuild()
    Object.assign(useDeploymentPickStore(), { bootDeployment: RUNNING })
    Object.assign(useWorkflowStore(), {
      modifiedWorkflows: [
        fromPartial<ComfyWorkflow>({
          path: 'workflows/lora-stack.json',
          isLoaded: true,
          isModified: true,
        }),
      ],
    })
    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )

    useToast().toasts[0].actions[0].onClick()

    await vi.waitFor(() =>
      expect(showUnsavedWorkDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Save your workflows before reloading?',
          denyLabel: 'Reload without saving',
          confirmLabel: 'Save and reload',
        }),
      ),
    )
  })

  it('says nothing more when the version notice already told of the new version', () => {
    const { store, frame } = startBuild()
    expect(useReleaseNoticeStore().claim('r-2')).toBe(true)

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )

    expect(toastTitles()).toEqual([])
    expect(store.session).toBeNull()
  })

  it('tells of the new version first, so the version notice stays quiet', () => {
    const { frame } = startBuild()

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )

    expect(toastTitles()).toEqual(['portrait-upscale now runs v2.'])
    expect(useReleaseNoticeStore().claim('r-2')).toBe(false)
  })

  const NEW_DEPLOYMENT: Deployment = {
    ...RUNNING,
    deployment_id: 'dep-9',
    release_id: 'r-9',
    build_id: 'b-9',
  }

  const startedNew = {
    ...started,
    kind: 'new',
    buildId: 'b-9',
    releaseId: 'r-9',
    version: 1,
    deploymentId: '',
  }

  function readyNewDeployment() {
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    const load = vi.spyOn(pickStore, 'load').mockImplementation(async () => {
      pickStore.state = listing([RUNNING, NEW_DEPLOYMENT])
    })
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', startAtNodes: true }, 'extensions')
    store.attach(frame)
    receive(startedNew, frame)
    receive(
      { type: 'deploy-sent', releaseId: 'r-9', deploymentId: 'dep-9' },
      frame,
    )
    receive(
      { type: 'deployment-ready', deploymentId: 'dep-9', releaseId: 'r-9' },
      frame,
    )
    const [toast] = useToast().toasts
    return { pickStore, toast, load }
  }

  it('switches to the deployment Platform made from Switch, though the build started without its id', async () => {
    const { pickStore, toast } = readyNewDeployment()
    const pick = vi.spyOn(pickStore, 'pick').mockResolvedValue(null)

    expect(toast.title).toBe('portrait-upscale is ready')
    expect(toast.actions.map((action) => action.label)).toEqual(['Switch'])
    toast.actions[0].onClick()

    await vi.waitFor(() =>
      expect(pick).toHaveBeenCalledExactlyOnceWith('dep-9'),
    )
  })

  function listingPicking(items: Deployment[], picked: string) {
    return reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: true,
        pick_required: false,
        items,
        picked_deployment_id: picked,
      }),
    )
  }

  it('reloads onto the new deployment from Switch when another tab has already picked it', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const { pickStore, toast, load } = readyNewDeployment()
    Object.assign(pickStore, { bootDeployment: RUNNING })
    load.mockImplementation(async () => {
      pickStore.state = listingPicking([RUNNING, NEW_DEPLOYMENT], 'dep-9')
    })

    toast.actions[0].onClick()

    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('reloads nothing from Switch when this tab already runs on the new deployment', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const { pickStore, toast, load } = readyNewDeployment()
    Object.assign(pickStore, { bootDeployment: NEW_DEPLOYMENT })
    load.mockImplementation(async () => {
      pickStore.state = listingPicking([RUNNING, NEW_DEPLOYMENT], 'dep-9')
    })
    const pick = vi.spyOn(pickStore, 'pick')

    await toast.actions[0].onClick()

    expect(pick).toHaveBeenCalledExactlyOnceWith('dep-9')
    expect(reload).not.toHaveBeenCalled()
  })

  it('says the deployments did not load, rather than switch nothing, when the listing is unavailable', async () => {
    const { pickStore, toast, load } = readyNewDeployment()
    load.mockImplementation(async () => {
      pickStore.state = { phase: 'hidden' }
    })
    useToast().dismissAll()

    toast.actions[0].onClick()

    await vi.waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'error',
          title: 'Could not switch',
          description: "Your deployments didn't load. Try again from Run on.",
        }),
      ]),
    )
  })

  it('gives up on Switch with Could not switch when the listing never answers', async () => {
    vi.useFakeTimers()
    const { pickStore, toast, load } = readyNewDeployment()
    load.mockReturnValue(new Promise<void>(() => {}))
    const pick = vi.spyOn(pickStore, 'pick').mockResolvedValue(null)
    useToast().dismissAll()

    toast.actions[0].onClick()
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_BACKSTOP_MS - 1)
    expect(useToast().toasts).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: 'Could not switch',
        description: "Your deployments didn't load. Try again from Run on.",
      }),
    ])
    expect(pick).not.toHaveBeenCalled()
  })

  it('opens Run on to start the new deployment, rather than pick it, once it has stopped', async () => {
    const { pickStore, toast, load } = readyNewDeployment()
    load.mockImplementation(async () => {
      pickStore.state = listing([
        RUNNING,
        { ...NEW_DEPLOYMENT, status: 'stopped', can_start: true },
      ])
    })
    const pick = vi.spyOn(pickStore, 'pick').mockResolvedValue(null)

    toast.actions[0].onClick()

    await vi.waitFor(() => expect(pickStore.switcherOpenAsks).toBe(1))
    expect(pick).not.toHaveBeenCalled()
  })

  it('switches to the new deployment the listing shows when a resumed build lands while the page is quiet', async () => {
    vi.useFakeTimers()
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', startAtNodes: true }, 'extensions')
    store.attach(frame)
    receive(startedNew, frame)
    reloadEditor(store)
    load.mockImplementation(async () => {
      pickStore.state = listing([RUNNING, NEW_DEPLOYMENT])
    })
    const pick = vi.spyOn(pickStore, 'pick').mockResolvedValue(null)

    store.resume()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)
    const [toast] = useToast().toasts
    toast.actions[0].onClick()

    await vi.waitFor(() =>
      expect(pick).toHaveBeenCalledExactlyOnceWith('dep-9'),
    )
  })

  it('switches to the deployment Platform named, not a newer one on the same release, when a resumed build lands', async () => {
    vi.useFakeTimers()
    const OTHER_ON_RELEASE: Deployment = {
      ...NEW_DEPLOYMENT,
      deployment_id: 'dep-10',
    }
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', startAtNodes: true }, 'extensions')
    store.attach(frame)
    receive(startedNew, frame)
    receive(
      { type: 'deploy-sent', releaseId: 'r-9', deploymentId: 'dep-9' },
      frame,
    )
    reloadEditor(store)
    load.mockImplementation(async () => {
      pickStore.state = listing([OTHER_ON_RELEASE, NEW_DEPLOYMENT, RUNNING])
    })
    const pick = vi.spyOn(pickStore, 'pick').mockResolvedValue(null)

    store.resume()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)
    const [toast] = useToast().toasts
    toast.actions[0].onClick()

    await vi.waitFor(() =>
      expect(pick).toHaveBeenCalledExactlyOnceWith('dep-9'),
    )
  })

  it('says so when the switch to the new deployment is refused', async () => {
    const { pickStore, toast } = readyNewDeployment()
    vi.spyOn(pickStore, 'pick').mockResolvedValue('Not allowed')
    useToast().dismissAll()

    toast.actions[0].onClick()

    await vi.waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'error',
          title: 'Could not switch',
          description: 'Not allowed',
        }),
      ]),
    )
  })

  it('keeps the build for a reload until it is ready', () => {
    const { frame } = startBuild()
    expect(
      JSON.parse(sessionStorage.getItem(KEPT_BUILD_KEY) ?? '{}'),
    ).toMatchObject({
      buildId: 'b-1',
      releaseId: 'r-2',
      workspaceId: 'ws-1',
      stage: 'building',
    })

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )
    expect(sessionStorage.getItem(KEPT_BUILD_KEY)).toBeNull()
  })

  it('hides rather than closes while the build runs', () => {
    const { store } = startBuild()
    store.reveal()

    store.dismiss()

    expect(store.isHidden).toBe(true)
    expect(store.session).not.toBeNull()
    expect(store.isShown).toBe(false)
  })

  it("shows a hidden build in the editor's new language", () => {
    const { store } = startBuild()
    store.dismiss()
    i18n.global.locale.value = 'ja'

    store.open({ step: 'models', deploymentId: 'dep-1' }, 'model_library')

    expect(store.isShown).toBe(true)
    expect(store.followsBuild).toBe(true)
    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'follow',
      release: 'r-2',
      locale: 'ja',
    })
  })

  it('shows the build again when asked for the deployment that is building', () => {
    const { store } = startBuild()
    const buildFrame = store.session?.id

    expect(
      store.open({ step: 'models', deploymentId: 'dep-1' }, 'model_library'),
    ).toBe(true)

    expect(store.isHidden).toBe(false)
    expect(store.isShown).toBe(true)
    expect(store.session?.id).toBe(buildFrame)
    expect(query(store.session?.url ?? '')).toMatchObject({ step: 'update' })
  })

  it.for<{ label: string; request: PlatformFrameRequest }>([
    {
      label: 'another deployment',
      request: { step: 'update', deploymentId: 'dep-2' },
    },
    {
      label: 'models for another deployment',
      request: { step: 'preinstall', deploymentId: 'dep-2' },
    },
    { label: 'a new deployment', request: { step: 'new', startAtNodes: true } },
  ])(
    'opens $label while the build runs, and keeps following the build',
    ({ request }) => {
      const { store } = startBuild()

      expect(store.open(request, 'pencil')).toBe(true)

      expect(store.isHidden).toBe(false)
      expect(query(store.session?.url ?? '')).toMatchObject({
        step: request.step,
      })
      expect(store.followsBuild).toBe(false)
      expect(store.build).toMatchObject({
        releaseId: 'r-2',
        stage: 'building',
      })
    },
  )

  it('opens another deployment on the building release, not the build progress', () => {
    const { store } = startBuild()
    useDeploymentPickStore().state = listing([
      { ...RUNNING, release_id: 'r-2' },
      { ...RUNNING, deployment_id: 'dep-2', release_id: 'r-2' },
    ])

    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')

    expect(store.followsBuild).toBe(false)
    expect(query(store.session?.url ?? '')).toMatchObject({ step: 'update' })
  })

  it('follows the build again, hidden, when the other dialog closes', () => {
    const { store } = startBuild()
    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')

    store.dismiss()

    expect(store.isHidden).toBe(true)
    expect(store.followsBuild).toBe(true)
    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'follow',
      release: 'r-2',
      version: '2',
    })
  })

  it('takes build news from the follow frame after the other dialog closes', () => {
    const { store } = startBuild()
    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')
    store.dismiss()
    const { frame } = framedWindow()
    store.attach(frame)

    receive(
      { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' },
      frame,
    )

    expect(store.build?.stage).toBe('deploying')
  })

  it('shows the build progress from another dialog when asked for the building deployment', () => {
    const { store } = startBuild()
    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')

    store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')

    expect(store.isHidden).toBe(false)
    expect(store.followsBuild).toBe(true)
    expect(query(store.session?.url ?? '')).toMatchObject({ step: 'follow' })
  })

  it('tells the build is ready from the listing while another dialog is open, and leaves that dialog open', async () => {
    vi.useFakeTimers()
    const { store, load } = startBuild()
    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...RUNNING, release_id: 'r-2' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toBeNull()
    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'update',
      deployment: 'dep-2',
    })
    expect(store.isHidden).toBe(false)
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_FINISH_GRACE_MS)
    expect(store.session).not.toBeNull()
    store.dismiss()
    expect(store.session).toBeNull()
  })

  const SECOND = {
    ...started,
    buildId: 'b-2',
    releaseId: 'r-7',
    version: 4,
    deploymentId: 'dep-2',
    deploymentName: 'flux-studio',
  }

  function startSecondBuildBeside() {
    const first = startBuild()
    first.store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')
    const { frame } = framedWindow()
    first.store.attach(frame)
    receive(SECOND, frame)
    return { ...first, frame }
  }

  it('follows a second build started beside the first, and still tells when the first is ready', async () => {
    vi.useFakeTimers()
    const { store, load } = startSecondBuildBeside()
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...RUNNING, release_id: 'r-2' }])
    })

    expect(store.build).toMatchObject({ releaseId: 'r-7', stage: 'building' })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(toastTitles()).toContain('portrait-upscale now runs v2.')
    expect(store.build).toMatchObject({ releaseId: 'r-7', stage: 'building' })
  })

  it('keeps the first build models in the import toast while a second build runs, then leaves them to the ready toast once the listing shows it ready', async () => {
    vi.useFakeTimers()
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const first = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(first.frame)
    receive({ ...started, models: ['juggernaut.safetensors'] }, first.frame)
    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')
    const second = framedWindow()
    store.attach(second.frame)
    receive(SECOND, second.frame)
    const statuses = () =>
      useAssetDownloadStore().downloadList.map((row) => row.status)

    expect(statuses()).toEqual(['running'])

    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...RUNNING, release_id: 'r-2' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(statuses()).toEqual([])
    expect(toastTitles()).toContain('portrait-upscale now runs v2.')
  })

  it('shows a parked build models in the import toast again after the editor reloads, and leaves them to the ready toast once the listing shows it ready', async () => {
    vi.useFakeTimers()
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const first = framedWindow()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'errors_panel')
    store.attach(first.frame)
    receive({ ...started, models: ['juggernaut.safetensors'] }, first.frame)
    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')
    const second = framedWindow()
    store.attach(second.frame)
    receive(SECOND, second.frame)
    store.close()
    useToast().dismissAll()
    useAssetDownloadStore().forgetBuildModels()
    const rows = () =>
      useAssetDownloadStore().downloadList.map((row) => ({
        name: row.assetName,
        status: row.status,
      }))

    expect(store.resume()).toBe(true)
    expect(rows()).toEqual([
      { name: 'juggernaut.safetensors', status: 'running' },
    ])

    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...RUNNING, release_id: 'r-2' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(rows()).toEqual([])
    expect(toastTitles()).toContain('portrait-upscale now runs v2.')
  })

  it('follows the first build again once the second one is ready', () => {
    const { store, frame } = startSecondBuildBeside()

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-2', releaseId: 'r-7' },
      frame,
    )

    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'building' })
    expect(store.isHidden).toBe(true)
    expect(store.followsBuild).toBe(true)
    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'follow',
      release: 'r-2',
    })
  })

  it('keeps the first build for a reload once the second one is ready', () => {
    const { frame } = startSecondBuildBeside()

    receive(
      { type: 'deployment-ready', deploymentId: 'dep-2', releaseId: 'r-7' },
      frame,
    )

    expect(
      JSON.parse(sessionStorage.getItem(KEPT_BUILD_KEY) ?? '{}'),
    ).toMatchObject({ buildId: 'b-1', releaseId: 'r-2', stage: 'building' })
  })

  function finishSecondFromListing() {
    const second = startSecondBuildBeside()
    const pickStore = useDeploymentPickStore()
    second.load.mockImplementation(async () => {
      pickStore.state = listing([
        { ...RUNNING, deployment_id: 'dep-2', release_id: 'r-7' },
      ])
    })
    return second
  }

  it('follows the first build straight away once the listing shows the second one ready', async () => {
    vi.useFakeTimers()
    const { store } = finishSecondFromListing()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'building' })
    expect(store.isHidden).toBe(true)
    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'follow',
      release: 'r-2',
    })
  })

  it('leaves a dialog opened after the second build is ready open, however often the listing shows it ready', async () => {
    vi.useFakeTimers()
    const { store } = finishSecondFromListing()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS * 3)

    store.open({ step: 'new' }, 'pencil')
    const opened = store.session?.id
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_FINISH_GRACE_MS)

    expect(store.session?.id).toBe(opened)
    expect(store.isHidden).toBe(false)
  })

  const THIRD = {
    ...started,
    buildId: 'b-3',
    releaseId: 'r-9',
    version: 5,
    deploymentId: 'dep-3',
    deploymentName: 'wan-video',
  }

  it('tells when each of two parked builds is ready', async () => {
    vi.useFakeTimers()
    const { store, load } = startSecondBuildBeside()
    store.open({ step: 'update', deploymentId: 'dep-3' }, 'pencil')
    const { frame } = framedWindow()
    store.attach(frame)
    receive(THIRD, frame)
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([
        { ...RUNNING, release_id: 'r-2' },
        { ...RUNNING, deployment_id: 'dep-2', release_id: 'r-7' },
      ])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(toastTitles()).toContain('portrait-upscale now runs v2.')
    expect(toastTitles()).toContain('flux-studio now runs v4.')
    expect(store.build).toMatchObject({ releaseId: 'r-9', stage: 'building' })
  })

  it('shows a parked build when its deployment is asked for, and parks the one that was followed', () => {
    const { store } = startSecondBuildBeside()

    store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')

    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'building' })
    expect(store.followsBuild).toBe(true)
    expect(store.isHidden).toBe(false)
    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'follow',
      release: 'r-2',
    })
    store.dismiss()
    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')
    expect(store.build).toMatchObject({ releaseId: 'r-7', stage: 'building' })
  })

  it('follows both builds again after the editor reloads', async () => {
    vi.useFakeTimers()
    const { store, load } = startSecondBuildBeside()
    reloadEditor(store)

    expect(store.resume()).toBe(true)
    expect(store.build).toMatchObject({ releaseId: 'r-7', stage: 'building' })
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...RUNNING, release_id: 'r-2' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(toastTitles()).toContain('portrait-upscale now runs v2.')
  })

  it.for([
    { sent: [], step: 'unknown' },
    {
      sent: [{ type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' }],
      step: 'deploy',
    },
  ])(
    'tells a resumed build failed when the listing shows it, though its frame says nothing, as a $step failure',
    async ({ sent, step }) => {
      vi.useFakeTimers()
      const { store, frame, load } = startBuild()
      for (const message of sent) receive(message, frame)
      reloadEditor(store)
      store.resume()
      const pickStore = useDeploymentPickStore()
      load.mockImplementation(async () => {
        pickStore.state = listing([
          { ...RUNNING, release_id: 'r-2', status: 'failed' },
        ])
      })

      await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

      expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'failed' })
      expect(toastTitles()).toHaveLength(1)
      expect(buildFailedEvents()).toEqual([
        expect.objectContaining({ failed: step, release_id: 'r-2' }),
      ])
    },
  )

  it('tells a resumed build failed once it has run past the age limit, and stops following it', async () => {
    vi.useFakeTimers()
    const { store } = startBuild()
    reloadEditor(store)
    store.resume()

    await vi.advanceTimersByTimeAsync(
      KEPT_BUILD_MAX_AGE_MS + PLATFORM_FRAME_RESUME_CHECK_MS,
    )

    expect(store.build).toBeNull()
    expect(store.session).toBeNull()
    expect(toastTitles()).toHaveLength(1)
  })

  it('starts the asked update instead of showing a build that has run past the age limit', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { store } = startBuild()
    store.dismiss()
    vi.setSystemTime(Date.now() + KEPT_BUILD_MAX_AGE_MS + 60_000)

    store.open({ step: 'update', deploymentId: 'dep-1' }, 'errors_panel')

    expect(query(store.session?.url ?? '')).toMatchObject({ step: 'update' })
    expect(store.followsBuild).toBe(false)
  })

  it('keeps a recent parked build when a build past the age limit is set aside for another deployment', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const startedAt = Date.now()
    const first = startBuild()
    vi.setSystemTime(startedAt + 90 * 60_000)
    first.store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')
    const { frame } = framedWindow()
    first.store.attach(frame)
    receive(SECOND, frame)
    const { store } = first
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')
    store.dismiss()
    vi.setSystemTime(startedAt + KEPT_BUILD_MAX_AGE_MS + 60_000)

    store.open({ step: 'update', deploymentId: 'dep-3' }, 'errors_panel')

    expect(query(store.session?.url ?? '')).toMatchObject({ step: 'update' })
    expect(store.parkedBuilds).toEqual([
      expect.objectContaining({ releaseId: 'r-7' }),
    ])
  })

  it('clears the ready notice of a parked build resumed after a reload once another account takes over', async () => {
    vi.useFakeTimers()
    const { store, load } = startSecondBuildBeside()
    reloadEditor(store)
    store.resume()
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...RUNNING, release_id: 'r-2' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)
    expect(toastTitles()).toContain('portrait-upscale now runs v2.')

    useAuthStore().currentUser = fromPartial<User>({ uid: 'uid-ben' })
    await vi.advanceTimersByTimeAsync(0)

    expect(toastTitles()).not.toContain('portrait-upscale now runs v2.')
  })

  it('keeps following a build when another deployment on its release fails', async () => {
    vi.useFakeTimers()
    const { store, load } = startBuild()
    store.open({ step: 'new' }, 'pencil')
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([
        {
          ...RUNNING,
          deployment_id: 'dep-5',
          release_id: 'r-2',
          status: 'failed',
        },
      ])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'building' })
  })

  it('keeps a new build running while another dialog is open and another deployment on its release fails', async () => {
    vi.useFakeTimers()
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([RUNNING])
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', startAtNodes: true }, 'extensions')
    store.attach(frame)
    receive(startedNew, frame)
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')
    load.mockImplementation(async () => {
      pickStore.state = listing([
        RUNNING,
        { ...NEW_DEPLOYMENT, deployment_id: 'dep-5', status: 'failed' },
      ])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-9', stage: 'building' })
  })

  it('tells a build failed when the listing shows its deployment failed while another dialog is open, then stops reading the listing', async () => {
    vi.useFakeTimers()
    const { store, load, frame } = startSecondBuildBeside()
    receive(
      { type: 'deployment-ready', deploymentId: 'dep-2', releaseId: 'r-7' },
      frame,
    )
    store.open({ step: 'new' }, 'pencil')
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([
        { ...RUNNING, release_id: 'r-2', status: 'failed' },
      ])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)
    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'failed' })
    const calls = load.mock.calls.length

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS * 3)

    expect(load.mock.calls.length).toBe(calls)
  })

  it('stops reading the listing once the last parked build is ready', async () => {
    vi.useFakeTimers()
    const { store, load } = startSecondBuildBeside()
    store.open({ step: 'update', deploymentId: 'dep-3' }, 'pencil')
    const pickStore = useDeploymentPickStore()
    const secondReady = {
      ...RUNNING,
      deployment_id: 'dep-2',
      release_id: 'r-7',
    }
    load.mockImplementation(async () => {
      pickStore.state = listing([secondReady])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)
    expect(store.build).toBeNull()

    load.mockImplementation(async () => {
      pickStore.state = listing([
        secondReady,
        { ...RUNNING, release_id: 'r-2' },
      ])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)
    expect(toastTitles()).toContain('portrait-upscale now runs v2.')
    const calls = load.mock.calls.length
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS * 3)

    expect(load.mock.calls.length).toBe(calls)
  })

  it('gives a dialog opened beside the build its own wait before saying Platform did not answer', async () => {
    vi.useFakeTimers()
    const { store } = startBuild()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_UNANSWERED_MS)
    expect(store.isUnanswered).toBe(true)

    store.open({ step: 'update', deploymentId: 'dep-2' }, 'pencil')

    expect(store.isUnanswered).toBe(false)
  })

  it('shows a new build when its deployment is asked for before Platform names it', () => {
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing([
      RUNNING,
      {
        ...RUNNING,
        deployment_id: 'dep-9',
        release_id: 'r-9',
        status: 'queued',
      },
    ])
    vi.spyOn(pickStore, 'load').mockResolvedValue()
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new', startAtNodes: true }, 'extensions')
    store.attach(frame)
    receive(
      {
        ...started,
        kind: 'new',
        buildId: 'b-9',
        releaseId: 'r-9',
        version: 1,
        deploymentId: '',
      },
      frame,
    )
    const buildFrame = store.session?.id

    store.open({ step: 'update', deploymentId: 'dep-9' }, 'pencil')

    expect(store.session?.id).toBe(buildFrame)
    expect(store.isHidden).toBe(false)
  })

  function reloadEditor(store: ReturnType<typeof usePlatformFrameStore>) {
    store.close()
    useToast().dismissAll()
  }

  it('follows a kept build again after the editor reloads, hidden at step=follow', () => {
    const { store } = startBuild()
    reloadEditor(store)

    expect(store.resume()).toBe(true)

    const url = store.session?.url ?? ''
    expect(url.startsWith(`${PLATFORM}/embed/custom-deployment?`)).toBe(true)
    expect(query(url)).toEqual({
      step: 'follow',
      release: 'r-2',
      version: '2',
      workspace: 'ws-1',
      locale: 'en',
      parent: window.location.origin,
    })
    expect(store.isHidden).toBe(true)
    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'building' })
    expect(toastTitles()).toEqual(['Building portrait-upscale'])
  })

  it.for([
    {
      label: 'nothing is kept',
      setUp: (store: ReturnType<typeof usePlatformFrameStore>) => {
        reloadEditor(store)
        sessionStorage.clear()
      },
    },
    {
      label: 'the flag is off',
      setUp: (store: ReturnType<typeof usePlatformFrameStore>) => {
        reloadEditor(store)
        Object.assign(useFeatureFlags().flags, {
          customDeploymentsEditorEnabled: false,
        })
      },
    },
    {
      label: 'the frame is already open',
      setUp: () => {},
    },
  ])('follows nothing again when $label', ({ setUp }) => {
    const { store } = startBuild()
    setUp(store)
    const before = store.session

    expect(store.resume()).toBe(false)
    expect(store.session).toBe(before)
  })

  it.for([
    {
      label: 'another workspace',
      setUp: () =>
        Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-2' }),
    },
    {
      label: 'another account',
      setUp: () => {
        useAuthStore().currentUser = fromPartial<User>({ uid: 'uid-ben' })
      },
    },
  ])(
    'forgets a kept build from $label instead of following it',
    ({ setUp }) => {
      const { store } = startBuild()
      reloadEditor(store)
      setUp()

      expect(store.resume()).toBe(false)
      expect(store.session).toBeNull()
      expect(store.build).toBeNull()
      expect(toastTitles()).toEqual([])
      expect(sessionStorage.getItem(KEPT_BUILD_KEY)).toBeNull()
    },
  )

  it('waits for the workspace before following a kept build', () => {
    const { store } = startBuild()
    reloadEditor(store)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })

    expect(store.resume()).toBe(false)
    expect(sessionStorage.getItem(KEPT_BUILD_KEY)).not.toBeNull()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    expect(store.resume()).toBe(true)
  })

  it('opens what was asked in the current workspace, not a build followed in another', () => {
    const { store } = startBuild()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-2' })

    expect(store.open({ step: 'new', startAtNodes: true }, 'extensions')).toBe(
      true,
    )

    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'new',
      workspace: 'ws-2',
    })
    expect(store.isHidden).toBe(false)
  })

  function replaceAccount() {
    useAuthStore().currentUser = fromPartial<User>({ uid: 'uid-ben' })
  }

  const lateFailure = {
    type: 'deploy-failed',
    releaseId: 'r-2',
    deploymentId: 'dep-1',
    reason: 'no GPU',
  }

  it.for([
    { stage: 'building', news: [] },
    {
      stage: 'deploying',
      news: [{ type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' }],
    },
  ])(
    'drops a build while $stage once another account takes over the editor',
    ({ news }) => {
      const { store, frame } = startBuild()
      for (const message of news) receive(message, frame)

      replaceAccount()
      receive(lateFailure, frame)

      expect(store.session).toBeNull()
      expect(store.build).toBeNull()
      expect(toastTitles()).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(KEPT_BUILD_KEY)).toBeNull()
      expect(store.resume()).toBe(false)
    },
  )

  it('clears every build notice of the account that left, not only the latest', () => {
    const { store, frame } = startBuild()
    receive(
      { type: 'build-failed', releaseId: 'r-2', reason: 'missing node' },
      frame,
    )
    const { frame: next } = framedWindow()
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')
    store.attach(next)
    receive({ ...started, buildId: 'b-2', releaseId: 'r-3', version: 3 }, next)
    useToast().info('Workflow saved')
    expect(toastTitles()).toHaveLength(3)

    replaceAccount()

    expect(toastTitles()).toEqual(['Workflow saved'])
  })

  function resumeOntoLanded() {
    vi.useFakeTimers()
    const { store, load } = startBuild()
    reloadEditor(store)
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([
        { ...RUNNING, release_id: 'r-2', release_version: 2 },
      ])
    })
    store.resume()
    const { frame } = framedWindow()
    store.attach(frame)
    return { store, frame }
  }

  it('says ready from the listing but keeps the quiet page while Platform may still apply settings', async () => {
    const { store, frame } = resumeOntoLanded()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(toastTitles()).toEqual(['portrait-upscale now runs v2.'])
    expect(sessionStorage.getItem(KEPT_BUILD_KEY)).toBeNull()
    expect(store.session).not.toBeNull()
    expect(store.isHidden).toBe(true)

    receive(
      { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' },
      frame,
    )
    receive(
      { type: 'deployment-ready', deploymentId: 'dep-1', releaseId: 'r-2' },
      frame,
    )

    expect(toastTitles()).toEqual(['portrait-upscale now runs v2.'])
    expect(store.session).toBeNull()
    expect(sessionStorage.getItem(KEPT_BUILD_KEY)).toBeNull()
  })

  it('tells of a settings failure Platform sends after the listing said ready', async () => {
    const { frame } = resumeOntoLanded()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    receive(
      {
        type: 'deploy-failed',
        releaseId: 'r-2',
        deploymentId: 'dep-1',
        reason: 'no GPU',
      },
      frame,
    )

    expect(toastTitles()).toEqual([
      "portrait-upscale didn't finish updating to v2.",
    ])
  })

  it('tells another account nothing of a quiet page still finishing', async () => {
    const { store, frame } = resumeOntoLanded()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    replaceAccount()
    receive(lateFailure, frame)

    expect(store.session).toBeNull()
    expect(store.build).toBeNull()
    expect(toastTitles()).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('lets the quiet page go once Platform has had time to finish', async () => {
    const { store } = resumeOntoLanded()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_FINISH_GRACE_MS - 1)
    expect(store.session).not.toBeNull()

    await vi.advanceTimersByTimeAsync(1)
    expect(store.session).toBeNull()
    expect(store.build).toBeNull()
  })

  it('keeps a build started while the quiet page finishes once that page would have gone', async () => {
    const { store, frame } = resumeOntoLanded()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    receive(
      {
        type: 'build-started',
        kind: 'update',
        buildId: 'b-2',
        releaseId: 'r-3',
        version: 3,
        deploymentId: 'dep-1',
        deploymentName: 'portrait-upscale',
        models: ['flux.safetensors'],
      },
      frame,
    )
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_FINISH_GRACE_MS)

    expect(store.session).not.toBeNull()
    expect(store.build?.buildId).toBe('b-2')
    expect(
      useAssetDownloadStore().downloadList.map((row) => row.status),
    ).toEqual(['running'])
  })

  it('keeps the quiet page hidden while it finishes', async () => {
    const { store } = resumeOntoLanded()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)
    const finishing = store.session

    store.reveal()
    store.dismiss()

    expect(store.session).toBe(finishing)
    expect(store.isHidden).toBe(true)
  })

  it('opens what a way in asks for once the build it finished is ready', async () => {
    const { store } = resumeOntoLanded()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.open({ step: 'new' }, 'extensions')).toBe(true)

    expect(store.isHidden).toBe(false)
    expect(store.build).toBeNull()
    expect(query(store.session?.url ?? '')).toMatchObject({ step: 'new' })
  })

  it('tells a resumed build failed from the listing when its page sends progress and then goes quiet', async () => {
    vi.useFakeTimers()
    const { store, load } = startBuild()
    reloadEditor(store)
    store.resume()
    const { frame } = framedWindow()
    store.attach(frame)

    receive(
      { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' },
      frame,
    )
    const pickStore = useDeploymentPickStore()
    load.mockImplementation(async () => {
      pickStore.state = listing([
        { ...RUNNING, release_id: 'r-2', status: 'failed' },
      ])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'failed' })
    expect(toastTitles()).toHaveLength(1)
  })

  function funnelEvents() {
    return vi
      .mocked(useTelemetry()!.trackCustomDeploymentEvent)
      .mock.calls.map(([event]) => event)
  }

  it('sends Dialog opened with the way in, then Create clicked once per build', () => {
    const { frame } = startBuild()
    receive(started, frame)

    expect(funnelEvents()).toEqual([
      {
        name: 'platform:editor_deploy_opened',
        properties: {
          entry: 'pencil',
          step: 'update',
          workspace_id: 'ws-1',
          deployment_id: 'dep-1',
        },
      },
      {
        name: 'platform:deployment_create_clicked',
        properties: {
          kind: 'update',
          workspace_id: 'ws-1',
          deployment_id: 'dep-1',
          release_id: 'r-2',
          build_id: 'b-1',
          version: 2,
        },
      },
    ])
  })

  it('sends no Dialog opened when a way in only shows the running build again', () => {
    const { store } = startBuild()
    store.dismiss()
    vi.mocked(useTelemetry()!.trackCustomDeploymentEvent).mockClear()

    store.open({ step: 'update', deploymentId: 'dep-1' }, 'pencil')

    expect(funnelEvents()).toEqual([])
  })

  it('sends nothing when it follows a kept build after a reload', () => {
    const { store } = startBuild()
    reloadEditor(store)
    vi.mocked(useTelemetry()!.trackCustomDeploymentEvent).mockClear()

    expect(store.resume()).toBe(true)
    const { frame } = framedWindow()
    store.attach(frame)
    receive(started, frame)

    expect(funnelEvents()).toEqual([])
  })

  it('sends nothing with the flag off', () => {
    Object.assign(useFeatureFlags().flags, {
      customDeploymentsEditorEnabled: false,
    })

    expect(usePlatformFrameStore().open({ step: 'new' }, 'extensions')).toBe(
      false,
    )
    expect(funnelEvents()).toEqual([])
  })

  describe('when the editor is signed in by an API key only', () => {
    beforeEach(() => {
      useAuthStore().currentUser = null
      const apiKeyStore = useApiKeyAuthStore()
      apiKeyStore.currentUser = fromPartial<
        NonNullable<typeof apiKeyStore.currentUser>
      >({ id: 'user-key' })
    })

    it('shows the build it follows again when Platform is opened', () => {
      const { store } = startBuild()

      expect(
        store.open({ step: 'models', deploymentId: 'dep-1' }, 'model_library'),
      ).toBe(true)

      expect(store.isHidden).toBe(false)
      expect(query(store.session?.url ?? '')).toMatchObject({
        step: 'update',
      })
    })

    it('follows its kept build again after the editor reloads', () => {
      const { store } = startBuild()
      reloadEditor(store)

      expect(store.resume()).toBe(true)
      expect(store.build).toMatchObject({
        accountId: 'user-key',
        releaseId: 'r-2',
      })
    })
  })
})

describe('following a build after every editor tab closed', () => {
  const NOW = Date.parse('2026-12-04T23:46:30Z')

  const CREATED: Deployment = {
    deployment_id: 'dep-9',
    deployment_name: 'qa-2-5',
    release_id: 'r-9',
    build_id: 'b-9',
    build_name: 'g-clean',
    release_version: 1,
    status: 'queued',
    can_start: false,
    created_at: '2026-12-04T23:46:30Z',
  }

  const started = {
    type: 'build-started',
    kind: 'new',
    buildId: 'b-9',
    buildName: 'g-clean',
    releaseId: 'r-9',
    version: 1,
    deploymentId: 'dep-9',
    deploymentName: 'qa-2-5',
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  function listedOnLoad(items: Deployment[]) {
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing(items)
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    return { pickStore, load }
  }

  function startInFirstTab() {
    listedOnLoad([CREATED])
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'extensions')
    store.attach(frame)
    receive(started, frame)
    return { store, frame }
  }

  function closeEveryTab(store: ReturnType<typeof usePlatformFrameStore>) {
    store.close()
    store.$dispose()
    delete getActivePinia()?.state.value[store.$id]
    useToast().dismissAll()
    sessionStorage.clear()
  }

  function openNewTab(items: Deployment[]) {
    vi.setSystemTime(NOW + 4 * 60_000)
    const { pickStore, load } = listedOnLoad(items)
    const store = usePlatformFrameStore()
    const followed = store.followListed()
    return { store, followed, pickStore, load }
  }

  it('tells the build is ready when it finished while no tab was open', () => {
    closeEveryTab(startInFirstTab().store)

    const { followed } = openNewTab([{ ...CREATED, status: 'ready' }])

    expect(followed).toBe(true)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success', title: 'qa-2-5 is ready' }),
    ])
  })

  it('picks up the deploy when the deployment is starting, which an adopted build would skip', () => {
    closeEveryTab(startInFirstTab().store)

    const { store } = openNewTab([{ ...CREATED, status: 'starting' }])

    expect(store.build).toMatchObject({
      releaseId: 'r-9',
      stage: 'deploying',
    })
    expect(query(store.session?.url ?? '')).toMatchObject({
      step: 'follow',
      release: 'r-9',
    })
    expect(store.isHidden).toBe(true)
  })

  it('follows the build quietly in the new tab while it still builds', () => {
    closeEveryTab(startInFirstTab().store)

    const { store } = openNewTab([CREATED])

    expect(store.build).toMatchObject({
      releaseId: 'r-9',
      stage: 'building',
      adopted: true,
    })
    expect(useToast().toasts).toEqual([])
  })

  it('takes the deployment from the listing when the build started without one', () => {
    listedOnLoad([])
    const first = usePlatformFrameStore()
    const { frame } = framedWindow()
    first.open({ step: 'new' }, 'extensions')
    first.attach(frame)
    receive({ ...started, deploymentId: '' }, frame)
    closeEveryTab(first)

    const { store } = openNewTab([{ ...CREATED, status: 'starting' }])

    expect(store.build).toMatchObject({
      deploymentId: 'dep-9',
      stage: 'deploying',
    })
  })

  it('keeps following a build with no deployment yet, and tells it once the listing shows it ready', async () => {
    listedOnLoad([])
    const first = usePlatformFrameStore()
    const { frame } = framedWindow()
    first.open({ step: 'new' }, 'extensions')
    first.attach(frame)
    receive({ ...started, deploymentId: '' }, frame)
    closeEveryTab(first)
    const { store, pickStore, load } = openNewTab([])

    expect(store.build).toMatchObject({ releaseId: 'r-9', deploymentId: '' })

    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...CREATED, status: 'ready' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success', title: 'qa-2-5 is ready' }),
    ])
  })

  function startWithoutDeployment() {
    listedOnLoad([])
    const first = usePlatformFrameStore()
    const { frame } = framedWindow()
    first.open({ step: 'new' }, 'extensions')
    first.attach(frame)
    receive({ ...started, deploymentId: '' }, frame)
    closeEveryTab(first)
  }

  it('tells a build failed once its deployment shows up failed after reopening', async () => {
    startWithoutDeployment()
    const { store, pickStore, load } = openNewTab([])

    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...CREATED, status: 'failed' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({
      stage: 'failed',
      deploymentId: 'dep-9',
    })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'error' }),
    ])
  })

  it('leaves the deployment unresolved while two deployments share its release', async () => {
    startWithoutDeployment()
    const { store, pickStore, load } = openNewTab([])

    load.mockImplementation(async () => {
      pickStore.state = listing([
        { ...CREATED, deployment_id: 'dep-8', status: 'failed' },
        CREATED,
      ])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-9', deploymentId: '' })
    expect(useToast().toasts).toEqual([])
  })

  it('saves the deployment id once the listing resolves it', async () => {
    startWithoutDeployment()
    const { pickStore, load } = openNewTab([])

    load.mockImplementation(async () => {
      pickStore.state = listing([CREATED])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(
      JSON.parse(
        localStorage.getItem('Comfy.Deployment.BrowserBuilds') ?? '[]',
      ),
    ).toEqual([
      expect.objectContaining({ releaseId: 'r-9', deploymentId: 'dep-9' }),
    ])
  })

  it('saves the deployment id the reopened follow frame sends', () => {
    startWithoutDeployment()
    const { store } = openNewTab([])
    const { frame } = framedWindow()
    store.attach(frame)

    receive(
      { type: 'deploy-sent', releaseId: 'r-9', deploymentId: 'dep-9' },
      frame,
    )

    expect(
      JSON.parse(
        localStorage.getItem('Comfy.Deployment.BrowserBuilds') ?? '[]',
      ),
    ).toEqual([
      expect.objectContaining({ releaseId: 'r-9', deploymentId: 'dep-9' }),
    ])
  })

  it('keeps a saved deployment id when the starting tab saves its build again without one', () => {
    listedOnLoad([])
    const first = usePlatformFrameStore()
    const { frame } = framedWindow()
    first.open({ step: 'new' }, 'extensions')
    first.attach(frame)
    receive({ ...started, deploymentId: '' }, frame)
    keepResolvedForBrowser({ ...first.build!, deploymentId: 'dep-9' })

    receive(
      {
        type: 'build-progress',
        releaseId: 'r-9',
        step: 2,
        of: 7,
        label: 'Hash',
      },
      frame,
    )

    expect(
      JSON.parse(
        localStorage.getItem('Comfy.Deployment.BrowserBuilds') ?? '[]',
      ),
    ).toEqual([
      expect.objectContaining({ releaseId: 'r-9', deploymentId: 'dep-9' }),
    ])
  })

  it('saves the deployment id the first listing resolves', () => {
    startWithoutDeployment()

    openNewTab([CREATED])

    expect(
      JSON.parse(
        localStorage.getItem('Comfy.Deployment.BrowserBuilds') ?? '[]',
      ),
    ).toEqual([
      expect.objectContaining({ releaseId: 'r-9', deploymentId: 'dep-9' }),
    ])
  })

  it('does not tell a sibling deployment on the same release as ready', async () => {
    startWithoutDeployment()
    const { store, pickStore, load } = openNewTab([])

    load.mockImplementation(async () => {
      pickStore.state = listing([
        { ...CREATED, deployment_id: 'dep-8', status: 'ready' },
        CREATED,
      ])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-9', deploymentId: '' })
    expect(useToast().toasts).toEqual([])
    expect(localStorage.getItem('Comfy.Deployment.BrowserBuilds')).toContain(
      'r-9',
    )
  })

  it('tells a parked build failed once its deployment shows up failed after reopening', async () => {
    startWithoutDeployment()
    const kept = JSON.parse(
      localStorage.getItem('Comfy.Deployment.BrowserBuilds') ?? '[]',
    )
    localStorage.setItem(
      'Comfy.Deployment.BrowserBuilds',
      JSON.stringify([
        ...kept,
        {
          ...kept[0],
          releaseId: 'r-10',
          deploymentId: 'dep-10',
          startedAt: kept[0].startedAt + 60_000,
        },
      ]),
    )
    const NEWER: Deployment = {
      ...CREATED,
      deployment_id: 'dep-10',
      deployment_name: 'newer',
      release_id: 'r-10',
      build_id: 'b-10',
    }
    const { store, pickStore, load } = openNewTab([NEWER])
    expect(store.parkedBuilds).toEqual([
      expect.objectContaining({ releaseId: 'r-9', deploymentId: '' }),
    ])

    load.mockImplementation(async () => {
      pickStore.state = listing([NEWER, { ...CREATED, status: 'failed' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.parkedBuilds).toEqual([])
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'error' }),
    ])
  })

  it('follows a newer build another editor started and parks the older one', () => {
    closeEveryTab(startInFirstTab().store)
    const NEWER: Deployment = {
      ...CREATED,
      deployment_id: 'dep-10',
      deployment_name: 'newer',
      release_id: 'r-10',
      build_id: 'b-10',
      created_at: '2026-12-04T23:48:30Z',
    }

    const { store } = openNewTab([CREATED, NEWER])

    expect(store.build).toMatchObject({ releaseId: 'r-10' })
    expect(store.parkedBuilds).toEqual([
      expect.objectContaining({ releaseId: 'r-9' }),
    ])
  })

  it('lets the build go quietly once two listings miss its deployment, deleted while no tab was open', async () => {
    closeEveryTab(startInFirstTab().store)
    const { store, pickStore } = openNewTab([])
    pickStore.state = listing([])

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toBeNull()
    expect(useToast().toasts).toEqual([])
  })

  it('keeps following when only one listing misses the deployment, as a listing fetched before it existed would', async () => {
    closeEveryTab(startInFirstTab().store)
    const { store } = openNewTab([])

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({
      releaseId: 'r-9',
      deploymentId: 'dep-9',
    })
  })

  it('counts a switch that keeps the same listing as one miss, not two', async () => {
    closeEveryTab(startInFirstTab().store)
    const { store, pickStore } = openNewTab([])
    pickStore.state = { ...pickStore.state }

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-9' })
  })

  it('keeps following an update build while its deployment stays stopped', async () => {
    const UPDATING: Deployment = { ...CREATED, status: 'stopped' }
    listedOnLoad([UPDATING])
    const first = usePlatformFrameStore()
    const { frame } = framedWindow()
    first.open({ step: 'update', deploymentId: 'dep-9' }, 'pencil')
    first.attach(frame)
    receive({ ...started, kind: 'update' }, frame)
    closeEveryTab(first)
    const { store } = openNewTab([UPDATING])

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-9', kind: 'update' })
  })

  it('lets a restored update go quietly once the deployment moved to a later release', async () => {
    listedOnLoad([{ ...CREATED, status: 'ready' }])
    const first = usePlatformFrameStore()
    const { frame } = framedWindow()
    first.open({ step: 'update', deploymentId: 'dep-9' }, 'pencil')
    first.attach(frame)
    receive({ ...started, kind: 'update', version: 2 }, frame)
    closeEveryTab(first)
    const { store } = openNewTab([
      { ...CREATED, status: 'ready', release_id: 'r-10', release_version: 3 },
    ])

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toBeNull()
    expect(useToast().toasts).toEqual([])
    expect(localStorage.getItem('Comfy.Deployment.BrowserBuilds')).toBeNull()
  })

  it('keeps the other builds when one kept entry no longer reads', () => {
    closeEveryTab(startInFirstTab().store)
    const kept = JSON.parse(
      localStorage.getItem('Comfy.Deployment.BrowserBuilds') ?? '[]',
    )
    localStorage.setItem(
      'Comfy.Deployment.BrowserBuilds',
      JSON.stringify([{ releaseId: 'r-old' }, ...kept]),
    )

    const { store } = openNewTab([CREATED])

    expect(store.build).toMatchObject({ releaseId: 'r-9' })
  })

  it('tells the ready build once the listing shows it ready', async () => {
    closeEveryTab(startInFirstTab().store)
    const { pickStore, load } = openNewTab([CREATED])
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...CREATED, status: 'ready' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(useToast().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'success', title: 'qa-2-5 is ready' }),
      ]),
    )
  })

  it('tells nothing again once a tab has told the build ready', () => {
    const first = startInFirstTab()
    receive(
      { type: 'deployment-ready', deploymentId: 'dep-9', releaseId: 'r-9' },
      first.frame,
    )
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ title: 'qa-2-5 is ready' }),
    ])
    closeEveryTab(first.store)

    const { store, followed } = openNewTab([{ ...CREATED, status: 'ready' }])

    expect(followed).toBe(false)
    expect(store.build).toBeNull()
    expect(useToast().toasts).toEqual([])
  })

  it('waits for the listing before following the build again', () => {
    closeEveryTab(startInFirstTab().store)
    const pickStore = useDeploymentPickStore()
    pickStore.state = { phase: 'idle' }
    const store = usePlatformFrameStore()

    expect(store.followListed()).toBe(false)

    pickStore.state = listing([{ ...CREATED, status: 'ready' }])
    expect(store.followListed()).toBe(true)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success', title: 'qa-2-5 is ready' }),
    ])
  })

  it('leaves the build for its own workspace', () => {
    closeEveryTab(startInFirstTab().store)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-team' })

    const { store, followed } = openNewTab([])

    expect(followed).toBe(false)
    expect(store.build).toBeNull()
  })
})

describe('following a build another editor started', () => {
  const NOW = Date.parse('2026-12-03T10:00:00Z')

  const BUILDING: Deployment = {
    deployment_id: 'dep-7',
    deployment_name: 'face-swap',
    release_id: 'r-7',
    build_id: 'b-7',
    build_name: 'face-swap',
    release_version: 1,
    status: 'queued',
    can_start: false,
    created_at: '2026-12-03T09:50:00Z',
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  function listedOnLoad(items: Deployment[]) {
    const pickStore = useDeploymentPickStore()
    pickStore.state = listing(items)
    const load = vi.spyOn(pickStore, 'load').mockResolvedValue()
    return { pickStore, load }
  }

  it('follows a new deployment the listing shows building, hidden at step=follow', () => {
    listedOnLoad([RUNNING, BUILDING])
    const store = usePlatformFrameStore()

    expect(store.followListed()).toBe(true)

    expect(query(store.session?.url ?? '')).toEqual({
      step: 'follow',
      release: 'r-7',
      version: '1',
      workspace: 'ws-1',
      locale: 'en',
      parent: window.location.origin,
    })
    expect(store.isHidden).toBe(true)
    expect(store.followsBuild).toBe(true)
    expect(store.build).toMatchObject({
      kind: 'new',
      deploymentId: 'dep-7',
      deploymentName: 'face-swap',
      releaseId: 'r-7',
      stage: 'building',
    })
  })

  it('shows the progress its frame sends', () => {
    listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    const { frame } = framedWindow()
    store.attach(frame)

    receive(
      {
        type: 'build-progress',
        releaseId: 'r-7',
        step: 3,
        of: 7,
        label: 'Installing nodes',
      },
      frame,
    )

    expect(store.build?.progress).toMatchObject({ step: 3, of: 7 })
  })

  it('tells the build is ready once the listing shows it ready', async () => {
    const { pickStore, load } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...BUILDING, status: 'ready' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success', title: 'face-swap is ready' }),
    ])
  })

  it('moves to deploying when the listing shows the deployment starting', async () => {
    const { pickStore, load } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...BUILDING, status: 'starting' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ stage: 'deploying' })
  })

  it('follows the newest and keeps polling the others', async () => {
    const OLDER: Deployment = {
      ...BUILDING,
      deployment_id: 'dep-6',
      deployment_name: 'older',
      release_id: 'r-6',
      build_id: 'b-6',
      created_at: '2026-12-03T09:40:00Z',
    }
    const { pickStore, load } = listedOnLoad([OLDER, BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...OLDER, status: 'ready' }, BUILDING])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-7' })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success', title: 'older is ready' }),
    ])
  })

  it.for<{ label: string; items: Deployment[] }>([
    { label: 'the listing shows nothing building', items: [RUNNING] },
    {
      label: 'the building deployment is older than a build can run',
      items: [{ ...RUNNING, status: 'queued' }],
    },
    {
      label: 'a deployment is starting, which a restart looks like too',
      items: [{ ...BUILDING, status: 'provisioning' }],
    },
    {
      label: 'the listed row names no build',
      items: [{ ...BUILDING, build_id: undefined }],
    },
  ])('follows nothing when $label', ({ items }) => {
    listedOnLoad(items)
    const store = usePlatformFrameStore()

    expect(store.followListed()).toBe(false)
    expect(store.session).toBeNull()
  })

  it('follows nothing when the listing hides builds', () => {
    const pickStore = useDeploymentPickStore()
    pickStore.state = reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: false,
        items: [BUILDING],
        pick_required: false,
      }),
    )
    const store = usePlatformFrameStore()

    expect(store.followListed()).toBe(false)
    expect(store.session).toBeNull()
  })

  it('does not read a restart of a deployment this tab saw stopped as a new build', () => {
    const { pickStore } = listedOnLoad([{ ...BUILDING, status: 'stopped' }])
    const store = usePlatformFrameStore()
    expect(store.followListed()).toBe(false)

    pickStore.state = listing([BUILDING])

    expect(store.followListed()).toBe(false)
    expect(store.build).toBeNull()
  })

  it('follows a new release of a deployment this tab saw stopped on an earlier one', () => {
    const { pickStore } = listedOnLoad([{ ...BUILDING, status: 'stopped' }])
    const store = usePlatformFrameStore()
    store.followListed()

    pickStore.state = listing([{ ...BUILDING, release_id: 'r-8' }])

    expect(store.followListed()).toBe(true)
    expect(store.build).toMatchObject({ releaseId: 'r-8' })
  })

  it('tells the build this tab started once, before its deployment is known', async () => {
    const { pickStore, load } = listedOnLoad([])
    const store = usePlatformFrameStore()
    const { frame } = framedWindow()
    store.open({ step: 'new' }, 'extensions')
    store.attach(frame)
    receive(
      {
        type: 'build-started',
        kind: 'new',
        buildId: 'b-7',
        releaseId: 'r-7',
        version: 1,
        deploymentId: '',
        deploymentName: 'face-swap',
      },
      frame,
    )
    store.close()
    pickStore.state = listing([BUILDING])
    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...BUILDING, status: 'ready' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(
      useToast().toasts.filter((toast) => toast.kind === 'success'),
    ).toEqual([
      expect.objectContaining({ kind: 'success', title: 'face-swap is ready' }),
    ])
  })

  it('keeps an open frame and tells the listed build ready beside it', async () => {
    const { pickStore, load } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.open({ step: 'new' }, 'extensions')
    const before = store.session

    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...BUILDING, status: 'ready' }])
    })
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.session).toBe(before)
    expect(store.build).toBeNull()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success', title: 'face-swap is ready' }),
    ])
  })

  it('tells a build that starts while another is followed once it is ready', async () => {
    const LATER: Deployment = {
      ...BUILDING,
      deployment_id: 'dep-8',
      deployment_name: 'later',
      release_id: 'r-8',
      build_id: 'b-8',
    }
    const { pickStore, load } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    pickStore.state = listing([BUILDING, LATER])
    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([BUILDING, { ...LATER, status: 'ready' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-7' })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'success', title: 'later is ready' }),
    ])
  })

  it('follows the next listed build once a followed one has failed', () => {
    const NEXT: Deployment = {
      ...BUILDING,
      deployment_id: 'dep-8',
      release_id: 'r-8',
      build_id: 'b-8',
    }
    const { pickStore } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    const { frame } = framedWindow()
    store.attach(frame)
    receive(
      { type: 'build-failed', releaseId: 'r-7', reason: 'freeze failed' },
      frame,
    )
    pickStore.state = listing([BUILDING, NEXT])

    expect(store.followListed()).toBe(true)
    expect(store.build).toMatchObject({ releaseId: 'r-8', stage: 'building' })
    expect(store.isHidden).toBe(true)
  })

  it('reports no failure for a build another editor started', () => {
    listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    const { frame } = framedWindow()
    store.attach(frame)

    receive(
      { type: 'build-failed', releaseId: 'r-7', reason: 'freeze failed' },
      frame,
    )

    expect(reportError).not.toHaveBeenCalled()
    expect(buildFailedEvents()).toEqual([])
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'error' }),
    ])
  })

  it('does not follow a build again once it has told its outcome', async () => {
    const { pickStore, load } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    const { frame } = framedWindow()
    store.attach(frame)
    receive(
      { type: 'build-failed', releaseId: 'r-7', reason: 'freeze failed' },
      frame,
    )
    store.close()
    load.mockResolvedValue()
    pickStore.state = listing([BUILDING])

    expect(store.followListed()).toBe(false)
  })

  it('keeps the told build in the tab, so a reload does not follow it again', () => {
    listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    const { frame } = framedWindow()
    store.attach(frame)

    receive(
      { type: 'build-failed', releaseId: 'r-7', reason: 'freeze failed' },
      frame,
    )

    expect(
      JSON.parse(
        sessionStorage.getItem('Comfy.Deployment.ToldReleases') ?? '[]',
      ),
    ).toEqual(['r-7'])
  })

  it('follows nothing for a deployment this tab started, after its Start settles', () => {
    const { pickStore } = listedOnLoad([])
    const starts = useDeploymentStartStore()
    starts.starts = new Map([['dep-7', { phase: 'requested' }]])
    pickStore.state = listing([BUILDING])
    const store = usePlatformFrameStore()

    expect(store.followListed()).toBe(false)

    starts.starts = new Map()
    pickStore.state = listing([{ ...BUILDING, status: 'provisioning' }])
    pickStore.state = listing([BUILDING])

    expect(store.followListed()).toBe(false)
    expect(store.build).toBeNull()
    expect(
      JSON.parse(
        sessionStorage.getItem('Comfy.Deployment.StartedHere') ?? '[]',
      ),
    ).toEqual(['dep-7'])
  })

  it('follows a new deployment of a Build whose earlier release was told', () => {
    const NEXT_RELEASE: Deployment = {
      ...BUILDING,
      deployment_id: 'dep-8',
      release_id: 'r-8',
      release_version: 2,
    }
    const { pickStore } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    const { frame } = framedWindow()
    store.attach(frame)
    receive(
      { type: 'build-failed', releaseId: 'r-7', reason: 'freeze failed' },
      frame,
    )
    store.close()
    pickStore.state = listing([BUILDING, NEXT_RELEASE])

    expect(store.followListed()).toBe(true)
    expect(store.build).toMatchObject({ releaseId: 'r-8' })
  })

  it('keeps following a picked-up build while its new deployment reads unhealthy', async () => {
    const { pickStore, load } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...BUILDING, status: 'unhealthy' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toMatchObject({ releaseId: 'r-7' })
  })

  it('lets a picked-up build go quietly once the listing stops showing it', async () => {
    const { pickStore, load } = listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    load.mockImplementation(async () => {
      pickStore.state = listing([{ ...BUILDING, status: 'stopped' }])
    })

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_RESUME_CHECK_MS)

    expect(store.build).toBeNull()
    expect(store.session).toBeNull()
    expect(useToast().toasts).toEqual([])
  })

  it('shows no Building notice when a reload resumes a picked-up build', () => {
    listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    store.followListed()
    store.close()
    useToast().dismissAll()

    expect(store.resume()).toBe(true)
    expect(useToast().toasts).toEqual([])
  })

  it('names a picked-up build by its deployment id when the listing has no name', () => {
    listedOnLoad([{ ...BUILDING, deployment_name: '', build_name: undefined }])
    const store = usePlatformFrameStore()

    store.followListed()

    expect(store.build?.deploymentName).toBe('dep-7')
  })

  it('resumes the build this tab kept rather than one from the listing', () => {
    listedOnLoad([BUILDING])
    const store = usePlatformFrameStore()
    sessionStorage.setItem(
      KEPT_BUILD_KEY,
      JSON.stringify({
        kind: 'update',
        buildId: 'b-1',
        accountId: 'uid-ana',
        workspaceId: 'ws-1',
        deploymentId: 'dep-1',
        deploymentName: 'portrait-upscale',
        releaseId: 'r-2',
        version: 2,
        previousReleaseId: 'r-1',
        previousVersion: 1,
        stage: 'building',
        progress: null,
        startedAt: NOW - 60_000,
      }),
    )

    expect(store.followListed()).toBe(true)
    expect(store.build).toMatchObject({ kind: 'update', releaseId: 'r-2' })
  })
})
