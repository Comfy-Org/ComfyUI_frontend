import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { handOverWorkflowOnClick } from '@/platform/workspace/platformWorkflowHandoff'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { keepBuild } from './platformFrameBuild'
import type { FollowedBuild } from './platformFrameBuild'
import PlatformFrameHost from './PlatformFrameHost.vue'
import {
  PLATFORM_FRAME_SANDBOX,
  PLATFORM_FRAME_UNANSWERED_MS,
  usePlatformFrameStore,
} from './platformFrameStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
  isDesktop: false,
}))
vi.mock(import('@/config/comfyApi'), () => ({
  getComfyPlatformBaseUrl: () => 'https://platform.comfy.org',
}))
vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/workspace/platformWorkflowHandoff'), { spy: true })

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const KEPT: FollowedBuild = {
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
  startedAt: Date.now(),
}

function renderHost() {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  render(PlatformFrameHost, { global: { plugins: [i18n] } })
  return user
}

beforeEach(() => {
  sessionStorage.clear()
  vi.useFakeTimers()
  Object.assign(useFeatureFlags().flags, {
    customDeploymentsEditorEnabled: true,
  })
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
  useAuthStore().currentUser = fromPartial<User>({ uid: 'uid-ana' })
})

afterEach(() => {
  usePlatformFrameStore().close()
})

describe('PlatformFrameHost', () => {
  it('shows nothing until a way in opens Platform', () => {
    renderHost()

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  function builderExits() {
    return vi
      .mocked(useTelemetry()!.trackCustomDeploymentEvent)
      .mock.calls.map(([event]) => event)
      .filter((event) => event.name === 'platform:editor_deploy_exited')
  }

  it('tracks the close button once with the last reported guidance and no workflow data', async () => {
    const user = renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'new', canvas: 'workflow' }, 'overview_dialog')
    await nextTick()
    const source = fromPartial<Window>({ postMessage: vi.fn() })
    store.attach(source)
    const sessionId = 'e4acdb3b-43b1-4671-8ce4-f6917042fad5'
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://platform.comfy.org',
        source,
        data: {
          type: 'builder-state',
          sessionId,
          compatibility: 'supported',
          guidance: 'cloud',
          acted: false,
          continued: false,
          workflow: 'private',
        },
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(store.session).toBeNull()
    window.dispatchEvent(new Event('pagehide'))

    expect(builderExits()).toEqual([
      {
        name: 'platform:editor_deploy_exited',
        properties: {
          entry: 'overview_dialog',
          workspace_id: 'ws-1',
          builder_session_id: sessionId,
          reason: 'close_button',
          cloud_compatibility: 'supported',
          guidance_shown: 'cloud',
          had_user_action: false,
          continued: false,
        },
      },
    ])
  })

  it('tracks the unloading page separately from a close before Builder reports', async () => {
    renderHost()
    usePlatformFrameStore().open(
      { step: 'new', canvas: 'workflow' },
      'run_on_row',
    )
    await nextTick()
    window.dispatchEvent(new Event('pagehide'))
    expect(builderExits()).toMatchObject([
      {
        properties: {
          reason: 'page_unload',
          had_user_action: null,
          cloud_compatibility: 'unknown',
        },
      },
    ])
  })

  it('frames the Platform page in a sandbox', async () => {
    renderHost()
    usePlatformFrameStore().open(
      { step: 'new', startAtNodes: true },
      'extensions',
    )
    await nextTick()

    const frame = screen.getByTestId('platform-frame')
    expect(frame).toHaveAttribute('sandbox', PLATFORM_FRAME_SANDBOX)
    expect(frame.getAttribute('src')).toMatch(
      /^https:\/\/platform\.comfy\.org\/embed\/custom-deployment\?step=new&start=nodes&/,
    )
    expect(screen.getByTestId('platform-frame-unanswered')).not.toBeVisible()
  })

  it('offers Open on Platform when the page does not answer within 10 s', async () => {
    renderHost()
    usePlatformFrameStore().open({ step: 'new' }, 'extensions')
    await nextTick()

    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_UNANSWERED_MS)
    await nextTick()

    expect(screen.getByTestId('platform-frame-unanswered')).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Open on Platform' }),
    ).toHaveAttribute('target', '_blank')
  })

  it.for([
    {
      label: 'a new deployment',
      request: { step: 'new' as const },
      path: '/profile/builds',
    },
    {
      label: 'a deployment',
      request: { step: 'nodes' as const, deploymentId: 'dep-1' },
      path: '/profile/deployments/dep-1',
    },
  ])(
    'points Open on Platform at the page for $label',
    async ({ request, path }) => {
      renderHost()
      usePlatformFrameStore().open(request, 'extensions')
      await nextTick()

      await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_UNANSWERED_MS)
      await nextTick()

      const href = screen
        .getByRole('link', { name: 'Open on Platform' })
        .getAttribute('href')
      expect(new URL(href ?? '').pathname).toBe(path)
    },
  )

  it.for([
    {
      label: 'a new Custom Build',
      request: { step: 'new' as const, handsOverWorkflow: true },
      handsOver: true,
    },
    {
      label: 'an existing Custom Build',
      request: {
        step: 'update' as const,
        deploymentId: 'dep-1',
        handsOverWorkflow: true,
      },
      handsOver: false,
    },
    {
      label: 'a Custom Build being pre-installed',
      request: {
        step: 'preinstall' as const,
        deploymentId: 'dep-1',
        handsOverWorkflow: true,
      },
      handsOver: false,
    },
  ])(
    'hands the workflow to a new build from Open on Platform only for $label',
    async ({ request, handsOver }) => {
      vi.mocked(handOverWorkflowOnClick).mockClear()
      const user = renderHost()
      usePlatformFrameStore().open(request, 'errors_panel')
      await nextTick()
      await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_UNANSWERED_MS)
      await nextTick()

      const stayOnPage = (event: Event) => event.preventDefault()
      window.addEventListener('click', stayOnPage)
      await user.click(screen.getByRole('link', { name: 'Open on Platform' }))
      window.removeEventListener('click', stayOnPage)

      expect(vi.mocked(handOverWorkflowOnClick).mock.calls.length).toBe(
        handsOver ? 1 : 0,
      )
    },
  )

  it("keeps Open on Platform on the Custom Build's page for an existing Custom Build", async () => {
    renderHost()
    usePlatformFrameStore().open(
      { step: 'update', deploymentId: 'dep-1', handsOverWorkflow: true },
      'errors_panel',
    )
    await nextTick()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_UNANSWERED_MS)
    await nextTick()

    const link = screen.getByRole('link', { name: 'Open on Platform' })
    expect(new URL(link.getAttribute('href') ?? '').pathname).toBe(
      '/profile/deployments/dep-1',
    )
    expect(link).toHaveAttribute('target', '_blank')
  })

  it.for([
    { way: 'the close button', close: 'button' },
    { way: 'Escape', close: 'escape' },
  ])('closes on $way', async ({ close }) => {
    const user = renderHost()
    usePlatformFrameStore().open({ step: 'new' }, 'extensions')
    await nextTick()

    if (close === 'button')
      await user.click(screen.getByRole('button', { name: 'Close' }))
    else await user.keyboard('{Escape}')
    await nextTick()

    expect(usePlatformFrameStore().session).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('frames the pre-install screen', async () => {
    renderHost()
    usePlatformFrameStore().open(
      { step: 'preinstall', deploymentId: 'dep-1' },
      'preinstall',
    )
    await nextTick()

    expect(
      screen.getByRole('dialog', {
        name: 'Install models to run this workflow',
      }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('platform-frame').getAttribute('src')).toMatch(
      /^https:\/\/platform\.comfy\.org\/embed\/custom-deployment\?step=preinstall&.*deployment=dep-1/,
    )
  })

  it('grows the pre-install frame to the wizard once Platform shows the models step', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'preinstall')
    await nextTick()
    expect(
      screen.getByRole('dialog', {
        name: 'Install models to run this workflow',
      }),
    ).toBeInTheDocument()

    const platformPage = fromPartial<Window>({ postMessage: vi.fn() })
    store.attach(platformPage)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'step-shown', step: 'models' },
        origin: 'https://platform.comfy.org',
        source: platformPage,
      }),
    )
    await nextTick()

    expect(
      screen.getByRole('dialog', { name: 'Custom Build' }),
    ).toBeInTheDocument()
  })

  it('fits the pre-install frame to the height Platform asks for', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'preinstall')
    store.contentHeight = 304
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('304px')
  })

  it('opens the pre-install frame at its smallest until Platform asks for a height', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'preinstall')
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('12rem')

    store.contentHeight = 304
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('304px')

    store.contentHeight = null
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('12rem')
  })

  it('lets a build limit screen during pre-install keep the full frame until it asks for a height', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'preinstall')
    store.isLimitShown = true
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('')
  })

  it('gives the pre-install frame its full size while Platform asks the person to sign in', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'preinstall')
    const platformPage = fromPartial<Window>({ postMessage: vi.fn() })
    store.attach(platformPage)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ready', signedIn: false },
        origin: 'https://platform.comfy.org',
        source: platformPage,
      }),
    )
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('')
  })

  it('fits the full frame to the height Platform asks for, within the viewport', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'errors_panel')
    store.contentHeight = 786
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('786px')
  })

  it('fits the frame to the progress Platform shows once a build starts from the update step', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'update', deploymentId: 'dep-1' }, 'errors_panel')
    const platformPage = fromPartial<Window>({ postMessage: vi.fn() })
    store.attach(platformPage)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          type: 'build-started',
          kind: 'update',
          buildId: 'b-1',
          releaseId: 'r-2',
          version: 2,
          deploymentId: 'dep-1',
          deploymentName: 'portrait-upscale',
        },
        origin: 'https://platform.comfy.org',
        source: platformPage,
      }),
    )
    await nextTick()

    const host = screen.getByTestId('platform-frame-host')
    expect(host.style.height).toBe('12rem')
    expect(host.className).toContain('max-w-180')
    expect(host.className).toContain('max-h-[min(64rem,calc(100dvh-3rem))]')

    store.contentHeight = 540
    await nextTick()

    expect(host.style.height).toBe('540px')
  })

  it('keeps the full frame for steps that do not fit their content', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'new' }, 'extensions')
    store.contentHeight = 304
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('')
  })

  it('fits the frame to the build limit screen while Platform shows it', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'new' }, 'extensions')
    store.isLimitShown = true
    store.contentHeight = 546
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('546px')

    store.isLimitShown = false
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('')
  })

  it('keeps the full frame once pre-install moves to the models step', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'preinstall', deploymentId: 'dep-1' }, 'preinstall')
    const platformPage = fromPartial<Window>({ postMessage: vi.fn() })
    store.attach(platformPage)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'step-shown', step: 'models' },
        origin: 'https://platform.comfy.org',
        source: platformPage,
      }),
    )
    store.contentHeight = 304
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('')
  })

  it('keeps the full frame when Platform asks for no height', async () => {
    renderHost()
    const store = usePlatformFrameStore()
    store.open({ step: 'new' }, 'extensions')
    await nextTick()

    expect(screen.getByTestId('platform-frame-host').style.height).toBe('')
  })

  it('follows a build kept from before the editor reloaded, with the frame hidden', async () => {
    keepBuild({ ...KEPT, startedAt: Date.now() })
    renderHost()
    await nextTick()

    expect(screen.getByTestId('platform-frame').getAttribute('src')).toMatch(
      /\?step=follow&workspace=ws-1&release=r-2&version=2&locale=en&parent=/,
    )
    expect(screen.getByTestId('platform-frame-host')).not.toBeVisible()
  })

  it.for([
    { way: 'the close button', close: 'button' },
    { way: 'Escape', close: 'escape' },
  ])(
    'hides the frame on $way while a build runs, keeping it mounted',
    async ({ close }) => {
      keepBuild({ ...KEPT, startedAt: Date.now() })
      const user = renderHost()
      await nextTick()
      const store = usePlatformFrameStore()
      const frame = screen.getByTestId('platform-frame')
      store.reveal()
      await vi.waitFor(() =>
        expect(screen.getByTestId('platform-frame-host')).toBeVisible(),
      )

      if (close === 'button')
        await user.click(screen.getByRole('button', { name: 'Close' }))
      else await user.keyboard('{Escape}')
      await nextTick()

      expect(store.session).not.toBeNull()
      expect(store.isHidden).toBe(true)
      expect(screen.getByTestId('platform-frame')).toBe(frame)
      expect(screen.getByTestId('platform-frame-host')).not.toBeVisible()
    },
  )

  it('shows the same page again when a hidden build is revealed', async () => {
    keepBuild({ ...KEPT, startedAt: Date.now() })
    renderHost()
    await nextTick()
    const frame = screen.getByTestId('platform-frame')

    usePlatformFrameStore().reveal()
    await nextTick()

    expect(screen.getByTestId('platform-frame')).toBe(frame)
    await vi.waitFor(() =>
      expect(screen.getByTestId('platform-frame-host')).toBeVisible(),
    )
    await vi.waitFor(() => expect(frame).toHaveFocus())
  })

  it('returns focus to Run on when a hidden build it shows again closes', async () => {
    keepBuild({ ...KEPT, startedAt: Date.now() })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(
      {
        components: { PlatformFrameHost },
        template: '<button>Run on</button><PlatformFrameHost />',
      },
      { global: { plugins: [i18n] } },
    )
    await nextTick()
    const frame = screen.getByTestId('platform-frame')
    const runOn = screen.getByRole('button', { name: 'Run on' })
    runOn.focus()

    usePlatformFrameStore().open(
      { step: 'update', deploymentId: KEPT.deploymentId },
      'pencil',
    )
    await vi.waitFor(() => expect(frame).toHaveFocus())
    await user.keyboard('{Escape}')

    await vi.waitFor(() => expect(runOn).toHaveFocus())
    expect(screen.getByTestId('platform-frame')).toBe(frame)
    expect(screen.getByTestId('platform-frame-host')).not.toBeVisible()
  })

  it('takes focus from a dialog that opened while it was hidden and reveals it', async () => {
    keepBuild({ ...KEPT, startedAt: Date.now() })
    const cardOpen = ref(false)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(
      {
        components: {
          Dialog,
          DialogContent,
          DialogPortal,
          DialogTitle,
          PlatformFrameHost,
        },
        setup: () => ({
          cardOpen,
          create: () => {
            usePlatformFrameStore().open(
              { step: 'update', deploymentId: KEPT.deploymentId },
              'pencil',
            )
            cardOpen.value = false
          },
        }),
        template: `
          <PlatformFrameHost />
          <Dialog v-model:open="cardOpen">
            <DialogPortal>
              <DialogContent :aria-describedby="undefined">
                <DialogTitle>Card</DialogTitle>
                <button @click="create">Create</button>
              </DialogContent>
            </DialogPortal>
          </Dialog>
        `,
      },
      { global: { plugins: [i18n] } },
    )
    await nextTick()
    const frame = screen.getByTestId('platform-frame')
    cardOpen.value = true

    await user.click(await screen.findByRole('button', { name: 'Create' }))

    await vi.waitFor(() => expect(frame).toHaveFocus())
    expect(screen.getByTestId('platform-frame')).toBe(frame)
    expect(screen.getByTestId('platform-frame-host')).toBeVisible()
    expect(screen.queryByRole('dialog', { name: 'Card' })).toBeNull()
  })

  it('leaves no overlay while nothing is open', async () => {
    renderHost()
    await nextTick()

    expect(screen.queryByTestId('dialog-overlay')).toBeNull()
  })

  it('leaves no overlay while the frame is hidden behind a build', async () => {
    keepBuild({ ...KEPT, startedAt: Date.now() })
    renderHost()
    await nextTick()

    expect(screen.queryByTestId('dialog-overlay')).toBeNull()
  })

  it('keeps following the build after Open on Platform takes it to a tab', async () => {
    keepBuild({ ...KEPT, startedAt: Date.now() })
    const user = renderHost()
    await nextTick()
    const store = usePlatformFrameStore()
    store.reveal()
    await vi.advanceTimersByTimeAsync(PLATFORM_FRAME_UNANSWERED_MS)
    await nextTick()

    await user.click(screen.getByRole('link', { name: 'Open on Platform' }))
    await nextTick()

    expect(store.build).toMatchObject({ releaseId: 'r-2', stage: 'building' })
    expect(store.session).not.toBeNull()
    expect(store.isHidden).toBe(true)
  })

  it('follows a kept build once the editor knows its workspace', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    keepBuild({ ...KEPT, startedAt: Date.now() })
    renderHost()
    await nextTick()
    expect(screen.queryByTestId('platform-frame-host')).toBeNull()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    await nextTick()

    expect(screen.getByTestId('platform-frame').getAttribute('src')).toMatch(
      /\?step=follow&workspace=ws-1&release=r-2&version=2&locale=en&parent=/,
    )
  })

  it('follows nothing kept while the flag is off', async () => {
    Object.assign(useFeatureFlags().flags, {
      customDeploymentsEditorEnabled: false,
    })
    keepBuild({ ...KEPT, startedAt: Date.now() })
    renderHost()
    await nextTick()

    expect(screen.queryByTestId('platform-frame-host')).toBeNull()
    expect(usePlatformFrameStore().build).toBeNull()
  })

  it('moves focus into the frame when it opens and keeps Tab inside the dialog', async () => {
    const user = renderHost()
    usePlatformFrameStore().open({ step: 'new' }, 'extensions')

    const frame = await screen.findByTestId('platform-frame')
    await vi.waitFor(() => expect(frame).toHaveFocus())
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
    await user.tab()
    expect(frame).toHaveFocus()
  })

  it('returns focus to where it was when the frame closes', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(
      {
        components: { PlatformFrameHost },
        template: '<button>Run on</button><PlatformFrameHost />',
      },
      { global: { plugins: [i18n] } },
    )
    const runOn = screen.getByRole('button', { name: 'Run on' })
    runOn.focus()
    usePlatformFrameStore().open({ step: 'new' }, 'extensions')
    const frame = await screen.findByTestId('platform-frame')
    await vi.waitFor(() => expect(frame).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Close' }))

    await vi.waitFor(() => expect(runOn).toHaveFocus())
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
