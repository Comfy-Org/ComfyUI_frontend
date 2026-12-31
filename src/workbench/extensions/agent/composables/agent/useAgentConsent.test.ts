import userEvent from '@testing-library/user-event'
import { cleanup, render, screen } from '@testing-library/vue'

import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
vi.mock(import('firebase/auth'))
import { setImmediate } from 'node:timers/promises'

import type { GlobalSetting } from '@comfyorg/ingest-types'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ref } from 'vue'
import { computed, defineComponent, effectScope, h, reactive, ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { SessionRevokedError } from '@/platform/auth/session/sessionRevokedError'
import { AuthStoreError, useAuthStore } from '@/platform/auth/stores/authStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useDialogStore } from '@/stores/dialogStore'
import type { DialogInstance } from '@/stores/dialogStore'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConsentIntroductionStore } from '@/workbench/extensions/agent/stores/agent/agentConsentIntroductionStore'
import { useAgentConsentStore } from '@/workbench/extensions/agent/stores/agent/agentConsentStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'

import { useAgentConsent } from './useAgentConsent'
import { useOpenAgentPanel } from './useOpenAgentPanel'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyApiBaseUrl: () => 'https://api.comfy.test',
  getComfyCloudBaseUrl: () => 'https://cloud.comfy.test',
}))

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: true,
}))

vi.mock(import('@/scripts/api'))

const fetchWithUnifiedRemint = vi.hoisted(() => vi.fn())
vi.mock(import('@/platform/auth/unified/remintRetry'), () => ({
  attachUnifiedRemintInterceptor: vi.fn(),
  fetchWithUnifiedRemint,
  provideUnifiedRemint: vi.fn(),
  shouldRemintCloudRequest: () => Promise.resolve(false),
}))

vi.mock(import('@/platform/auth/composables/useAuthDialogs'))

const reportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError,
}))

const telemetry = vi.hoisted(() => ({
  trackAgentConsentShown: vi.fn(),
  trackAgentConsentResolved: vi.fn(),
  trackAgentConsentOfferExited: vi.fn(),
  trackAgentPanelOpened: vi.fn(),
}))
vi.mock<unknown>(import('@comfyorg/telemetry'), () => ({
  useTelemetry: () => telemetry,
}))

async function renderConsentCard(dialog: {
  component: unknown
  contentProps: Record<string, unknown>
}) {
  render(
    defineComponent({
      setup: () => () =>
        h(dialog.component as Parameters<typeof h>[0], dialog.contentProps),
    }),
    { global: { plugins: [i18n] } },
  )
  await screen.findByRole('heading', {
    name: i18n.global.t('agent.consent.title'),
  })
}

function clickCardAction(action: 'accept' | 'reject') {
  return userEvent.click(
    screen.getByRole('button', {
      name: i18n.global.t(`agent.consent.${action}`),
    }),
  )
}

async function waitForConsentDialog() {
  const dialogStore = useDialogStore()
  await vi.waitFor(() => {
    expect(dialogStore.dialogStack).toHaveLength(1)
  })
  return dialogStore.dialogStack[0]
}

const stored: GlobalSetting = {
  key: 'Comfy.AgentPanel.ConsentAccepted',
  value: true,
  updated_at: '2026-09-09T00:00:00Z',
}
const settingResponse = (accepted: boolean) =>
  new Response(
    JSON.stringify(
      accepted
        ? stored
        : {
            code: 'NOT_FOUND',
            message: 'Setting is not set for this user and workspace',
          },
    ),
    { status: accepted ? 200 : 404 },
  )
const savedResponse = () => settingResponse(true)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function startConsent() {
  const dialog = await waitForConsentDialog()
  const accept = dialog.contentProps.onAccept
  if (typeof accept !== 'function') throw new Error('Missing consent action')
  accept()
}

function dismissConsent(dialog: DialogInstance) {
  const close = dialog.dialogComponentProps.onClose
  if (typeof close !== 'function') throw new Error('Missing close handler')
  close()
}

describe('useAgentConsent', () => {
  beforeEach(() => {
    distribution.isCloud = false
    useCurrentUser().isLoggedIn = computed(() => true)
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: 'account-a' }))
    localStorage.clear()
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-a',
    })
    Object.assign(useTeamWorkspaceStore(), {
      workspaceTransitionGeneration: 0,
    })
    vi.mocked(useTeamWorkspaceStore().initialize).mockResolvedValue(undefined)
    vi.mocked(useAuthStore().getUserAuthHeader).mockResolvedValue({
      Authorization: 'Bearer account-a-token',
    })
    Object.assign(useAuthStore(), { isAuthenticated: true })
    vi.mocked(useAuthStore().getWorkspaceAuthTokenOrThrow).mockResolvedValue(
      'workspace-a-token',
    )
    vi.mocked(api.fetchApi).mockReset()
    fetchWithUnifiedRemint.mockReset()
    fetchWithUnifiedRemint.mockResolvedValue(settingResponse(false))
    reportError.mockReset()
  })

  it.for(['first_load', 'button_click'] as const)(
    'reports the card as shown with trigger %s when it mounts',
    async (trigger) => {
      const request = useAgentConsent().withConsent(trigger, vi.fn())
      const dialog = await waitForConsentDialog()

      expect(telemetry.trackAgentConsentShown).not.toHaveBeenCalled()
      await renderConsentCard(dialog)
      expect(telemetry.trackAgentConsentShown.mock.calls).toEqual([
        [{ trigger }],
      ])

      await clickCardAction('reject')
      await request
    },
  )

  it.for([
    {
      action: 'Agree and continue with sign in',
      signedOut: true,
      key: 'Comfy.AgentConsent.IntroductionResponded.signed-out',
    },
    {
      action: 'Skip for now',
      signedOut: false,
      key: 'Comfy.AgentConsent.IntroductionResponded.account-a.workspace-a',
    },
  ])(
    'remembers the introduction response to $action for its scope',
    async ({ action, signedOut, key }) => {
      useCurrentUser().isLoggedIn = computed(() => !signedOut)
      useCurrentUser().resolvedUserInfo = computed(() =>
        signedOut ? null : { id: 'account-a' },
      )
      vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValueOnce(false)
      const onOpen = vi.fn()
      const request = useAgentConsent().withConsent('button_click', onOpen)
      const dialog = await waitForConsentDialog()
      await renderConsentCard(dialog)

      expect(localStorage.getItem(key)).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: action }))
      await request

      await vi.waitFor(() => {
        expect(localStorage.getItem(key)).toBe('true')
      })
      expect(useAgentConsentStore().accepted).toBe(false)
      expect(onOpen).not.toHaveBeenCalled()
    },
  )

  it('does not remember a card that was dismissed without a decision', async () => {
    const request = useAgentConsent().withConsent('first_load', vi.fn())
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    useDialogStore().closeDialog({ key: 'agent-consent' })
    await request

    expect(
      localStorage.getItem(
        'Comfy.AgentConsent.IntroductionResponded.account-a.workspace-a',
      ),
    ).toBeNull()
  })

  it('stops the panel opening by itself once the user declines', async () => {
    localStorage.setItem('Comfy.AgentPanel.activationVisits', '1')
    const request = useAgentConsent().withConsent('first_load', vi.fn())
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    await clickCardAction('reject')
    await request

    expect(
      localStorage.getItem('Comfy.AgentPanel.autoOpenEnded'),
    ).not.toBeNull()
  })

  it('keeps the automatic opens when the card is dismissed without a decision', async () => {
    localStorage.setItem('Comfy.AgentPanel.activationVisits', '1')
    const request = useAgentConsent().withConsent('first_load', vi.fn())
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    useDialogStore().closeDialog({ key: 'agent-consent' })
    await request

    expect(localStorage.getItem('Comfy.AgentPanel.autoOpenEnded')).toBeNull()
  })

  it('reports a rejection as the resolved decision', async () => {
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    await clickCardAction('reject')
    await request

    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'rejected', save_error_shown: false }],
    ])
    expect(onOpen).not.toHaveBeenCalled()
  })

  it.for([
    { host: 'Local', cloud: false, arrange: () => {} },
    {
      host: 'Cloud',
      cloud: true,
      arrange: () => {
        vi.mocked(api.apiURL).mockImplementation(
          (path) => `https://api.comfy.test/api${path}`,
        )
        vi.mocked(useAuthStore().getWorkspaceAuthHeader).mockResolvedValue({
          Authorization: 'Bearer workspace-a-token',
        })
      },
    },
  ])(
    'records Skip as an introduction response and writes no consent on $host',
    async ({ cloud, arrange }) => {
      distribution.isCloud = cloud
      arrange()
      const request = useAgentConsent().withConsent('first_load', vi.fn())
      const dialog = await waitForConsentDialog()
      await renderConsentCard(dialog)

      await clickCardAction('reject')
      await request

      expect(useDialogStore().dialogStack).toEqual([])
      expect(
        useAgentConsentIntroductionStore().hasResponded(
          'account-a.workspace-a',
        ),
      ).toBe(true)
      expect(fetchWithUnifiedRemint).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ method: 'POST' }),
        expect.anything(),
      )
    },
  )

  it('reports an acceptance as the resolved decision once the save lands', async () => {
    fetchWithUnifiedRemint
      .mockResolvedValueOnce(settingResponse(false))
      .mockResolvedValueOnce(savedResponse())
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    await clickCardAction('accept')
    await request

    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'accepted', save_error_shown: false }],
    ])
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('reports no outcome while a failed save leaves the card open', async () => {
    fetchWithUnifiedRemint
      .mockResolvedValueOnce(settingResponse(false))
      .mockRejectedValueOnce(new Error('offline'))
    void useAgentConsent().withConsent('button_click', vi.fn())
    const dialog = await waitForConsentDialog()

    await renderConsentCard(dialog)
    await clickCardAction('accept')
    await vi.waitFor(() => {
      expect(dialog.contentProps.error).toBe('save')
    })

    expect(
      localStorage.getItem(
        'Comfy.AgentConsent.IntroductionResponded.account-a.workspace-a',
      ),
    ).toBe('true')
    expect(useAgentConsentStore().accepted).toBe(false)
    expect(telemetry.trackAgentConsentResolved).not.toHaveBeenCalled()
  })

  it('reports a dismissal as its own outcome, not as an unresolved card', async () => {
    const request = useAgentConsent().withConsent('button_click', vi.fn())
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)
    ;(dialog.dialogComponentProps.onClose as () => void)()
    await request

    expect(telemetry.trackAgentConsentShown).toHaveBeenCalledOnce()
    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'dismissed', save_error_shown: false }],
    ])
    expect(telemetry.trackAgentConsentOfferExited).not.toHaveBeenCalled()
  })

  it.for([
    {
      close: 'the user closes the card',
      reported: 'a dismissal',
      exits: [['dismissed']],
      closeCard: (dialog: { dialogComponentProps: { onClose?: unknown } }) =>
        (dialog.dialogComponentProps.onClose as () => void)(),
    },
    {
      close: 'its workspace changes',
      reported: 'nothing',
      exits: [],
      closeCard: () => {
        Object.assign(useTeamWorkspaceStore(), {
          activeWorkspaceId: 'workspace-b',
        })
      },
    },
  ])('tells the caller $reported when $close', async ({ exits, closeCard }) => {
    const onExit = vi.fn()
    const request = useAgentConsent().withConsent('button_click', vi.fn(), {
      onExit,
    })
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)
    closeCard(dialog)
    await request

    expect(onExit.mock.calls).toEqual(exits)
  })

  it('separates giving up after a failed save from walking away', async () => {
    fetchWithUnifiedRemint
      .mockResolvedValueOnce(settingResponse(false))
      .mockRejectedValueOnce(new Error('offline'))
    const request = useAgentConsent().withConsent('button_click', vi.fn())
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    await clickCardAction('accept')
    await vi.waitFor(() => {
      expect(dialog.contentProps.error).toBe('save')
    })
    ;(dialog.dialogComponentProps.onClose as () => void)()
    await request

    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'dismissed', save_error_shown: true }],
    ])
  })

  it('reports a card closed before it rendered as an exit, not a dismissal', async () => {
    const request = useAgentConsent().withConsent('first_load', vi.fn())
    const dialog = await waitForConsentDialog()

    // No `renderConsentCard`: the async card chunk has not mounted, so there is
    // no impression for an outcome to resolve.
    ;(dialog.dialogComponentProps.onClose as () => void)()
    await request

    expect(telemetry.trackAgentConsentShown).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentResolved).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentOfferExited.mock.calls).toEqual([
      [
        {
          exit: 'card_closed_before_mount',
          stage: 'request',
          retry_armed: false,
          trigger: 'first_load',
        },
      ],
    ])
  })

  it('waits for the account setting to load before deciding whether to ask', async () => {
    let finishLoad = (_response: Response): void => {}
    fetchWithUnifiedRemint.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishLoad = resolve
        }),
    )
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)

    expect(useDialogStore().dialogStack).toHaveLength(0)
    expect(onOpen).not.toHaveBeenCalled()

    await vi.waitFor(() => {
      expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    })
    finishLoad(settingResponse(false))
    const dialog = await waitForConsentDialog()
    ;(dialog.contentProps.onReject as () => void)()
    await Promise.resolve(request)
  })

  it('shows a load failure on the card with the load title', async () => {
    fetchWithUnifiedRemint.mockRejectedValueOnce(new Error('offline'))
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()

    expect(dialog.contentProps.error).toBe('load')
    await renderConsentCard(dialog)
    expect(screen.getByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.consent.loadErrorTitle'),
    )
    expect(useToast().toasts).toEqual([])
    expect(onOpen).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentOfferExited).not.toHaveBeenCalled()

    dismissConsent(dialog)
    await request
  })

  it('reports a load the server refused for a revoked session as a warning', async () => {
    fetchWithUnifiedRemint.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: 'session_revoked', message: 'revoked' }),
        { status: 401 },
      ),
    )

    const request = useAgentConsent().withConsent('button_click', vi.fn())
    const dialog = await waitForConsentDialog()

    expect(dialog.contentProps.error).toBe('load')
    expect(reportError).toHaveBeenCalledWith(
      expect.any(SessionRevokedError),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_consent_setting_load_failure',
        level: 'warning',
        tags: { failure_code: 'SESSION_REVOKED' },
      }),
    )

    dismissConsent(dialog)
    await request
  })

  it('reports a rate-limited load to Datadog only', async () => {
    fetchWithUnifiedRemint.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Too Many Requests' }), {
        status: 429,
      }),
    )

    const request = useAgentConsent().withConsent('button_click', vi.fn())
    const dialog = await waitForConsentDialog()

    expect(dialog.contentProps.error).toBe('load')
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_consent_setting_load_failure',
      sentryMode: 'never',
    })

    dismissConsent(dialog)
    await request
  })

  it('still reports a load the server refused without a session at error level', async () => {
    fetchWithUnifiedRemint.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: 'no_session', message: 'Unauthorized' }),
        { status: 401 },
      ),
    )

    const request = useAgentConsent().withConsent('button_click', vi.fn())
    const dialog = await waitForConsentDialog()

    expect(dialog.contentProps.error).toBe('load')
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_consent_setting_load_failure',
    })

    dismissConsent(dialog)
    await request
  })

  it('shows the load alert again after another failed retry and does not add a toast', async () => {
    const secondLoad = deferred<Response>()
    fetchWithUnifiedRemint
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(secondLoad.promise)
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    await userEvent.click(
      screen.getByRole('button', { name: i18n.global.t('g.close') }),
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.consent.tryAgain'),
      }),
    )
    await vi.waitFor(() => {
      expect(dialog.contentProps.error).toBe('')
      expect(dialog.contentProps.accepting).toBe(true)
    })

    secondLoad.reject(new Error('still offline'))
    await vi.waitFor(() => {
      expect(dialog.contentProps.error).toBe('load')
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.consent.loadErrorTitle'),
    )
    expect(useToast().toasts).toEqual([])
    expect(onOpen).not.toHaveBeenCalled()

    dismissConsent(dialog)
    await request
  })

  it('reports a rate-limited load retry to Datadog only', async () => {
    fetchWithUnifiedRemint
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Too Many Requests' }), {
          status: 429,
        }),
      )
    const request = useAgentConsent().withConsent('button_click', vi.fn())
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)
    vi.mocked(reportError).mockClear()

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.consent.tryAgain'),
      }),
    )
    await vi.waitFor(() => {
      expect(dialog.contentProps.error).toBe('load')
    })
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_consent_setting_load_failure',
      sentryMode: 'never',
    })

    dismissConsent(dialog)
    await request
  })

  async function retryFailedLoad(stored: boolean) {
    fetchWithUnifiedRemint
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(settingResponse(stored))
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.consent.tryAgain'),
      }),
    )
    await vi.waitFor(() =>
      expect(fetchWithUnifiedRemint).toHaveBeenCalledTimes(2),
    )
    return { onOpen, request, dialog }
  }

  it('keeps the card open without an answer or decision when a load retry finds no consent', async () => {
    const { onOpen, request, dialog } = await retryFailedLoad(false)
    await vi.waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: i18n.global.t('agent.consent.accept'),
        }),
      ).toBeEnabled(),
    )

    expect(onOpen).not.toHaveBeenCalled()
    expect(
      useAgentConsentIntroductionStore().hasResponded('account-a.workspace-a'),
    ).toBe(false)
    expect(telemetry.trackAgentConsentResolved).not.toHaveBeenCalled()

    dismissConsent(dialog)
    await request
  })

  it('opens the agent without an answer or decision when a load retry finds stored consent', async () => {
    const { onOpen, request } = await retryFailedLoad(true)
    await request

    expect(onOpen).toHaveBeenCalledOnce()
    expect(
      useAgentConsentIntroductionStore().hasResponded('account-a.workspace-a'),
    ).toBe(false)
    expect(telemetry.trackAgentConsentResolved).not.toHaveBeenCalled()
  })

  it('separates a failed scope probe from a failed consent read', async () => {
    // Signed in, but the account has not resolved to a user id, so `ensureScope`
    // raises before any read is attempted. The message it raises is the one
    // `load` also raises when its auth header is missing, which is why the
    // reason comes from which call was in flight rather than from the error.
    useCurrentUser().resolvedUserInfo = computed(() => null)
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    await request

    expect(fetchWithUnifiedRemint).not.toHaveBeenCalled()
    expect(useDialogStore().dialogStack).toHaveLength(0)
    expect(onOpen).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentOfferExited.mock.calls).toEqual([
      [
        {
          exit: 'scope_probe_failed',
          stage: 'request',
          retry_armed: false,
          trigger: 'button_click',
        },
      ],
    ])
  })

  it('reports a request whose workspace setup failed as one grouped warning, not a consent read error', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    const setupFailure = new AuthStoreError('使用者未驗證')
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(
      setupFailure,
    )

    await useAgentConsent().withConsent('button_click', vi.fn())

    expect(fetchWithUnifiedRemint).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledWith(setupFailure, {
      surface: 'agent',
      errorType: 'agent_consent_setting_load_failure',
      level: 'warning',
      tags: {
        consent_stage: 'workspace_scope',
        failure_code: 'workspace_scope',
      },
      fingerprint: [
        'agent-consent-workspace-scope',
        'agent_consent_setting_load_failure',
        'AuthStoreError',
      ],
    })
  })

  it('keeps the workspace-scope grouping when workspace setup ends on a revoked session', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    const revoked = new SessionRevokedError('revoked')
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(revoked)

    await useAgentConsent().withConsent('button_click', vi.fn())

    expect(reportError).toHaveBeenCalledWith(revoked, {
      surface: 'agent',
      errorType: 'agent_consent_setting_load_failure',
      level: 'warning',
      tags: {
        consent_stage: 'workspace_scope',
        failure_code: 'SESSION_REVOKED',
      },
      fingerprint: [
        'agent-consent-workspace-scope',
        'agent_consent_setting_load_failure',
        revoked.name,
      ],
    })
  })

  it('names the scope moving while it was still being resolved', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockImplementationOnce(
      async () => {
        Object.assign(useTeamWorkspaceStore(), {
          activeWorkspaceId: 'workspace-b',
          workspaceTransitionGeneration:
            useTeamWorkspaceStore().workspaceTransitionGeneration + 1,
        })
      },
    )
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('first_load', onOpen)
    await request

    expect(fetchWithUnifiedRemint).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentOfferExited.mock.calls).toEqual([
      [
        {
          exit: 'scope_changed_before_read',
          stage: 'request',
          retry_armed: false,
          trigger: 'first_load',
        },
      ],
    ])
  })

  it('names the scope moving while the consent read was in flight', async () => {
    const load = deferred<Response>()
    fetchWithUnifiedRemint.mockReturnValueOnce(load.promise)
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('first_load', onOpen)
    await vi.waitFor(() => {
      expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    })
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-b',
      workspaceTransitionGeneration:
        useTeamWorkspaceStore().workspaceTransitionGeneration + 1,
    })
    load.resolve(settingResponse(false))
    await request

    expect(useDialogStore().dialogStack).toHaveLength(0)
    expect(onOpen).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentOfferExited.mock.calls).toEqual([
      [
        {
          exit: 'scope_changed_after_read',
          stage: 'request',
          retry_armed: false,
          trigger: 'first_load',
        },
      ],
    ])
  })

  it('reports a repeated attempt each time rather than once per page load', async () => {
    useCurrentUser().resolvedUserInfo = computed(() => null)

    await useAgentConsent().withConsent('button_click', vi.fn())
    await useAgentConsent().withConsent('button_click', vi.fn())

    expect(telemetry.trackAgentConsentOfferExited).toHaveBeenCalledTimes(2)
  })

  it('allows dismissing the first-use card outside the dialog', async () => {
    const request = useAgentConsent().withConsent('button_click', vi.fn())

    const dialog = await waitForConsentDialog()

    expect(dialog.dialogComponentProps.dismissOnPointerDownOutside).toBe(true)

    ;(dialog.contentProps.onReject as () => void)()
    await Promise.resolve(request)
  })

  it('keeps the panel closed until acceptance is durably saved', async () => {
    let finishSave = (_response: Response): void => {}
    fetchWithUnifiedRemint
      .mockResolvedValueOnce(settingResponse(false))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishSave = resolve
          }),
      )
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()

    ;(dialog.contentProps.onAccept as () => void)()

    await vi.waitFor(() => {
      expect(fetchWithUnifiedRemint).toHaveBeenLastCalledWith(
        'https://api.comfy.test/api/global-settings',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer workspace-a-token',
          }),
          body: JSON.stringify({ key: stored.key, value: true }),
        }),
        false,
      )
    })
    expect(dialog.contentProps.accepting).toBe(true)
    expect(onOpen).not.toHaveBeenCalled()

    finishSave(savedResponse())
    await Promise.resolve(request)

    expect(onOpen).toHaveBeenCalledOnce()
    expect(useDialogStore().dialogStack).toHaveLength(0)
  })

  it('settles a local handoff that overlaps a topbar consent request', async ({
    onTestFinished,
  }) => {
    const load = deferred<Response>()
    fetchWithUnifiedRemint.mockReturnValueOnce(load.promise)
    const panel = useAgentPanelStore()
    panel.enabled = true
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const opener = scope.run(() => useOpenAgentPanel('cloud_button'))
    assert.exists(opener)
    const onTopbarAccept = vi.fn(() => panel.open())

    const topbarRequest = useAgentConsent().withConsent(
      'button_click',
      onTopbarAccept,
    )
    await vi.waitFor(() => expect(fetchWithUnifiedRemint).toHaveBeenCalled())
    const handoffRequest = opener.open('Run on Cloud')
    load.resolve(settingResponse(false))
    const dialog = await waitForConsentDialog()

    await vi.waitFor(() => expect(opener.isOpening.value).toBe(false))
    await expect(handoffRequest).resolves.toBe(false)
    expect(useDialogStore().dialogStack).toEqual([dialog])
    expect(panel.pendingCloudHandoff).toBeNull()

    fetchWithUnifiedRemint.mockResolvedValueOnce(savedResponse())
    await startConsent()
    await topbarRequest
    expect(onTopbarAccept).toHaveBeenCalledOnce()
    await expect(opener.open('Run on Cloud')).resolves.toBe(true)
    expect(panel.pendingCloudHandoff).toBe('Run on Cloud')
  })

  it.for<{
    name: string
    prompt: string | AgentPromptDraft
    expected: AgentPromptDraft
  }>([
    {
      name: 'a string prompt',
      prompt: 'A knitted octopus',
      expected: { text: 'A knitted octopus' },
    },
    {
      name: 'a full composer draft',
      prompt: {
        text: 'Make it rain',
        attachments: [],
        workflowReferences: [
          { id: 'wf-1', name: 'Street night', textOffset: 0 },
        ],
      },
      expected: {
        text: 'Make it rain',
        attachments: [],
        workflowReferences: [
          { id: 'wf-1', name: 'Street night', textOffset: 0 },
        ],
      },
    },
    {
      name: 'a reference-only draft',
      prompt: {
        text: '',
        workflowReferences: [
          { id: 'wf-1', name: 'Street night', textOffset: 0 },
        ],
      },
      expected: {
        text: '',
        workflowReferences: [
          { id: 'wf-1', name: 'Street night', textOffset: 0 },
        ],
      },
    },
  ])(
    'queues $name for send instead of prefill in send mode',
    async ({ prompt, expected }, { onTestFinished }) => {
      fetchWithUnifiedRemint.mockResolvedValueOnce(settingResponse(true))
      const panel = useAgentPanelStore()
      panel.enabled = true
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const opener = scope.run(() => useOpenAgentPanel('new_tab'))
      assert.exists(opener)

      await expect(opener.open(prompt, () => true, 'send')).resolves.toBe(true)

      expect(panel.pendingSendPrompt).toMatchObject(expected)
      expect(panel.pendingCloudHandoff).toBeNull()
    },
  )

  it('does not show consent when the panel becomes unavailable during the consent read', async ({
    onTestFinished,
  }) => {
    const load = deferred<Response>()
    fetchWithUnifiedRemint.mockReturnValueOnce(load.promise)
    const panel = useAgentPanelStore()
    panel.enabled = true
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const opener = scope.run(() => useOpenAgentPanel('cloud_button'))
    assert.exists(opener)
    const request = opener.open()
    await setImmediate()

    panel.enabled = false
    load.resolve(settingResponse(false))
    await setImmediate()

    expect(useDialogStore().dialogStack).toHaveLength(0)
    await expect(request).resolves.toBe(false)
    expect(panel.isVisible).toBe(false)
  })

  it('asks canShow only after the setting has loaded and keeps the card off when it says no', async () => {
    const load = deferred<Response>()
    fetchWithUnifiedRemint.mockReturnValueOnce(load.promise)
    const onOpen = vi.fn()
    const canShow = vi.fn(() => false)
    const request = useAgentConsent().withConsent('button_click', onOpen, {
      canShow,
    })

    await setImmediate()
    expect(canShow).not.toHaveBeenCalled()

    load.resolve(settingResponse(false))
    await request

    expect(canShow).toHaveBeenCalledOnce()
    expect(useDialogStore().dialogStack).toHaveLength(0)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('keeps the card retryable and the panel closed when saving fails', async () => {
    fetchWithUnifiedRemint
      .mockResolvedValueOnce(settingResponse(false))
      .mockRejectedValueOnce(new Error('offline'))
    const onOpen = vi.fn()
    void useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()

    ;(dialog.contentProps.onAccept as () => void)()

    await vi.waitFor(() => {
      expect(dialog.contentProps.error).toBe('save')
    })
    expect(dialog.contentProps.accepting).toBe(false)
    expect(onOpen).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('writes no consent when the account has no workspace token', async () => {
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    vi.mocked(useAuthStore().getWorkspaceAuthTokenOrThrow).mockRejectedValue(
      new Error('token exchange failed'),
    )
    fetchWithUnifiedRemint.mockClear()

    ;(dialog.contentProps.onAccept as () => void)()
    await vi.waitFor(() => {
      expect(dialog.contentProps.error).toBe('save')
    })

    expect(fetchWithUnifiedRemint).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ method: 'POST' }),
      expect.anything(),
    )
    expect(useAuthStore().getUserAuthHeader).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()

    useDialogStore().closeDialog({ key: 'agent-consent' })
    await request
  })

  it('keeps a missing-auth save retryable in the same account', async () => {
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    vi.mocked(
      useAuthStore().getWorkspaceAuthTokenOrThrow,
    ).mockRejectedValueOnce(new Error('token exchange failed'))

    ;(dialog.contentProps.onAccept as () => void)()
    await vi.waitFor(() => expect(dialog.contentProps.error).toBe('save'))
    expect(useDialogStore().dialogStack).toHaveLength(1)
    expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    expect(onOpen).not.toHaveBeenCalled()

    fetchWithUnifiedRemint.mockResolvedValueOnce(savedResponse())
    ;(dialog.contentProps.onAccept as () => void)()
    await request
    expect(onOpen).toHaveBeenCalledOnce()
    expect(useDialogStore().dialogStack).toHaveLength(0)
  })

  it('does not apply an open consent card to a different account', async () => {
    const identity = ref('account-a')
    useCurrentUser().resolvedUserInfo = computed(() => ({
      id: identity.value,
    }))
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()

    identity.value = 'account-b'
    ;(dialog.contentProps.onAccept as () => void)()
    await request

    expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    expect(onOpen).not.toHaveBeenCalled()
    expect(useDialogStore().dialogStack).toHaveLength(0)
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    {
      scope: 'account',
      change: (userId: Ref<string>) => {
        userId.value = 'account-b'
      },
    },
    {
      scope: 'workspace',
      change: () => {
        Object.assign(useTeamWorkspaceStore(), {
          activeWorkspaceId: 'workspace-b',
        })
      },
    },
  ])(
    'closes a card when its $scope changes before a decision',
    async ({ change }) => {
      const userId = ref('account-a')
      useCurrentUser().resolvedUserInfo = computed(() => ({
        id: userId.value,
      }))
      const onSend = vi.fn()
      const request = useAgentConsent().withConsent('first_message', onSend)
      const dialog = await waitForConsentDialog()

      change(userId)
      await vi.waitFor(() =>
        expect(useDialogStore().dialogStack).toHaveLength(0),
      )
      const accept = dialog.contentProps.onAccept
      assert(typeof accept === 'function')
      accept()
      await request

      expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
      expect(onSend).not.toHaveBeenCalled()
    },
  )

  it('authenticates signed-out Local users before saving to their account', async () => {
    const authState = reactive<{ loggedIn: boolean; identity: string | null }>({
      loggedIn: false,
      identity: null,
    })
    useCurrentUser().isLoggedIn = computed(() => authState.loggedIn)
    useCurrentUser().resolvedUserInfo = computed(() =>
      authState.identity ? { id: authState.identity } : null,
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockImplementationOnce(
      async () => {
        Object.assign(useTeamWorkspaceStore(), {
          activeWorkspaceId: 'workspace-a',
        })
      },
    )
    vi.mocked(useAuthDialogs().showSignInDialog).mockImplementationOnce(
      async () => {
        expect(useAgentConsentIntroductionStore().isContinuingSignIn).toBe(true)
        authState.loggedIn = true
        authState.identity = 'account-a'
        return true
      },
    )
    fetchWithUnifiedRemint.mockResolvedValueOnce(savedResponse())
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)
    expect(screen.queryByText("You'll sign in next.")).not.toBeInTheDocument()
    expect(
      screen.getByText(
        /By clicking Agree and continue, you agree to its usage\./,
      ),
    ).toBeInTheDocument()
    expect(fetchWithUnifiedRemint).not.toHaveBeenCalled()
    expect(useAuthDialogs().showSignInDialog).not.toHaveBeenCalled()
    const continueButton = screen.getByRole('button', {
      name: 'Agree and continue with sign in',
    })
    expect(continueButton).not.toHaveAccessibleDescription()
    await userEvent.click(continueButton)
    await request

    expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce()
    expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce()
    expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    expect(fetchWithUnifiedRemint).toHaveBeenCalledWith(
      'https://api.comfy.test/api/global-settings',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ key: stored.key, value: true }),
      }),
      false,
    )
    expect(onOpen).toHaveBeenCalledOnce()
    expect(useAgentConsentIntroductionStore().isContinuingSignIn).toBe(false)
    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'accepted_pending_sign_in', save_error_shown: false }],
      [{ decision: 'accepted', save_error_shown: false }],
    ])
  })

  it('waits for a sign-in to resolve its account before saving consent', async () => {
    const authState = reactive<{ loggedIn: boolean; identity: string | null }>({
      loggedIn: false,
      identity: null,
    })
    useCurrentUser().isLoggedIn = computed(() => authState.loggedIn)
    useCurrentUser().resolvedUserInfo = computed(() =>
      authState.identity ? { id: authState.identity } : null,
    )
    vi.mocked(useAuthDialogs().showSignInDialog).mockImplementationOnce(
      async () => {
        setTimeout(() => {
          authState.loggedIn = true
          authState.identity = 'account-a'
        }, 0)
        return true
      },
    )
    fetchWithUnifiedRemint.mockResolvedValueOnce(savedResponse())
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    ;(dialog.contentProps.onAccept as () => void)()
    await request

    expect(reportError).not.toHaveBeenCalled()
    expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    expect(onOpen).toHaveBeenCalledOnce()
    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'accepted_pending_sign_in', save_error_shown: false }],
      [{ decision: 'accepted', save_error_shown: false }],
    ])
  })

  it('asks for consent again after a user cancels sign-in', async () => {
    useCurrentUser().isLoggedIn = computed(() => false)
    useCurrentUser().resolvedUserInfo = computed(() => null)
    vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValueOnce(false)
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    await renderConsentCard(dialog)
    await userEvent.click(
      screen.getByRole('button', { name: 'Agree and continue with sign in' }),
    )
    await request

    expect(fetchWithUnifiedRemint).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'accepted_pending_sign_in', save_error_shown: false }],
    ])
    expect(
      localStorage.getItem(
        'Comfy.AgentConsent.IntroductionResponded.signed-out',
      ),
    ).toBe('true')
    expect(useAgentConsentStore().accepted).toBe(false)

    const retry = useAgentConsent().withConsent('button_click', onOpen)
    const nextDialog = await waitForConsentDialog()
    expect(nextDialog.contentProps.requiresSignIn).toBe(true)
    expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce()
    const reject = nextDialog.contentProps.onReject
    assert(typeof reject === 'function')
    reject()
    await retry
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('reports when signed-out acceptance cannot resolve a persistence scope', async () => {
    useCurrentUser().isLoggedIn = computed(() => false)
    const signedIn = ref(false)
    useCurrentUser().resolvedUserInfo = computed(() =>
      signedIn.value ? { id: 'account-a' } : null,
    )
    vi.mocked(useAuthDialogs().showSignInDialog).mockImplementationOnce(
      async () => {
        signedIn.value = true
        return true
      },
    )
    vi.spyOn(useAgentConsentStore(), 'ensureScope').mockResolvedValueOnce(null)
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    ;(dialog.contentProps.onAccept as () => void)()
    await request

    expect(onOpen).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'accepted_pending_sign_in', save_error_shown: false }],
      [{ decision: 'accept_not_persisted', save_error_shown: false }],
    ])
  })

  it('reports when signed-out acceptance resolves but does not persist', async () => {
    useCurrentUser().isLoggedIn = computed(() => false)
    const signedIn = ref(false)
    useCurrentUser().resolvedUserInfo = computed(() =>
      signedIn.value ? { id: 'account-a' } : null,
    )
    vi.mocked(useAuthDialogs().showSignInDialog).mockImplementationOnce(
      async () => {
        signedIn.value = true
        return true
      },
    )
    vi.spyOn(useAgentConsentStore(), 'ensureScope').mockResolvedValueOnce(
      'account-a/workspace-a',
    )
    vi.spyOn(useAgentConsentStore(), 'accept').mockResolvedValueOnce(false)
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    ;(dialog.contentProps.onAccept as () => void)()
    await request

    expect(onOpen).not.toHaveBeenCalled()
    expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
      [{ decision: 'accepted_pending_sign_in', save_error_shown: false }],
      [{ decision: 'accept_not_persisted', save_error_shown: false }],
    ])
  })

  it('shows a sign-in failure on the card with the sign-in title', async () => {
    const authState = reactive<{ loggedIn: boolean; identity: string | null }>({
      loggedIn: false,
      identity: null,
    })
    useCurrentUser().isLoggedIn = computed(() => authState.loggedIn)
    useCurrentUser().resolvedUserInfo = computed(() =>
      authState.identity ? { id: authState.identity } : null,
    )
    const error = new Error('Sign-in chunk could not load')
    vi.mocked(useAuthDialogs().showSignInDialog).mockRejectedValueOnce(error)
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    await renderConsentCard(await waitForConsentDialog())
    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.consent.agreeAndContinue'),
      }),
    )
    cleanup()
    const dialog = await vi.waitFor(() => {
      const open = useDialogStore().dialogStack[0]
      expect(open.contentProps.error).toBe('signIn')
      return open
    })

    await renderConsentCard(dialog)
    expect(screen.getByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.consent.signInErrorTitle'),
    )
    expect(useToast().toasts).toEqual([])
    expect(fetchWithUnifiedRemint).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledWith(error, {
      surface: 'agent',
      errorType: 'agent_consent_sign_in_failure',
    })

    vi.mocked(useAuthDialogs().showSignInDialog).mockImplementationOnce(
      async () => {
        authState.loggedIn = true
        authState.identity = 'account-a'
        return true
      },
    )
    fetchWithUnifiedRemint.mockResolvedValueOnce(savedResponse())
    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.consent.tryAgain'),
      }),
    )
    await request
    expect(onOpen).toHaveBeenCalledOnce()
    expect(telemetry.trackAgentConsentShown).toHaveBeenCalledTimes(2)
    expect(
      telemetry.trackAgentConsentResolved.mock.calls.map(
        ([event]) => event.decision,
      ),
    ).toEqual([
      'accepted_pending_sign_in',
      'accepted_pending_sign_in',
      'accepted',
    ])
  })

  it('does not let a closed dialog save failure change a replacement dialog', async () => {
    const oldSave = deferred<Response>()
    const newSave = deferred<Response>()
    fetchWithUnifiedRemint
      .mockResolvedValueOnce(settingResponse(false))
      .mockReturnValueOnce(oldSave.promise)
      .mockReturnValueOnce(newSave.promise)
    const oldOpen = vi.fn()
    const first = useAgentConsent().withConsent('button_click', oldOpen)
    await startConsent()
    await vi.waitFor(() =>
      expect(fetchWithUnifiedRemint).toHaveBeenCalledTimes(2),
    )

    useDialogStore().closeDialog({ key: 'agent-consent' })
    await first
    const newOpen = vi.fn()
    const second = useAgentConsent().withConsent('button_click', newOpen)
    await startConsent()
    await vi.waitFor(() =>
      expect(fetchWithUnifiedRemint).toHaveBeenCalledTimes(3),
    )

    oldSave.reject(new Error('Old save failed'))
    await setImmediate()
    expect(useDialogStore().dialogStack[0].contentProps).toMatchObject({
      accepting: true,
      error: '',
    })
    expect(reportError).not.toHaveBeenCalled()

    newSave.resolve(savedResponse())
    await second
    expect(oldOpen).not.toHaveBeenCalled()
    expect(newOpen).toHaveBeenCalledOnce()
    expect(useDialogStore().dialogStack).toHaveLength(0)
  })

  it('opens without a card when the account setting is already accepted', async () => {
    fetchWithUnifiedRemint.mockResolvedValueOnce(settingResponse(true))
    const onOpen = vi.fn()

    const request = useAgentConsent().withConsent('button_click', onOpen)
    await vi.waitFor(() => {
      expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    })
    await request

    expect(onOpen).toHaveBeenCalledOnce()
    expect(useDialogStore().dialogStack).toHaveLength(0)
  })

  it('asks again after Skip without recording a decline', async () => {
    const firstRequest = useAgentConsent().withConsent('button_click', vi.fn())
    const firstDialog = await waitForConsentDialog()

    ;(firstDialog.contentProps.onReject as () => void)()
    await Promise.resolve(firstRequest)

    expect(useDialogStore().dialogStack).toHaveLength(0)

    const secondRequest = useAgentConsent().withConsent('button_click', vi.fn())
    const secondDialog = await waitForConsentDialog()
    expect(secondDialog.key).toBe('agent-consent')
    ;(secondDialog.contentProps.onReject as () => void)()
    await Promise.resolve(secondRequest)
  })
  it('does not apply an open consent card to another workspace', async () => {
    const onOpen = vi.fn()
    const request = useAgentConsent().withConsent('button_click', onOpen)
    const dialog = await waitForConsentDialog()
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-b',
    })
    Object.assign(useTeamWorkspaceStore(), {
      workspaceTransitionGeneration:
        useTeamWorkspaceStore().workspaceTransitionGeneration + 1,
    })
    fetchWithUnifiedRemint.mockResolvedValueOnce(savedResponse())
    ;(dialog.contentProps.onAccept as () => void)()
    await request
    expect(fetchWithUnifiedRemint).toHaveBeenCalledOnce()
    expect(onOpen).not.toHaveBeenCalled()
  })

  describe('accepting while signed out across a page reload', () => {
    const PENDING_KEY = 'Comfy.AgentPanel.PendingSignInAccept'

    function signedOut() {
      useCurrentUser().isLoggedIn = computed(() => false)
      useCurrentUser().resolvedUserInfo = computed(() => null)
    }

    function signedIn() {
      useCurrentUser().isLoggedIn = computed(() => true)
      useCurrentUser().resolvedUserInfo = computed(() => ({ id: 'account-a' }))
    }

    function holdDraft(text: string) {
      useAgentConversationStore().startPendingSend({
        clientMessageId: `cm-${text}`,
        text,
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      useAgentComposerStore().startGateHold(`cm-${text}`)
    }

    function scopeResolves() {
      vi.spyOn(useAgentConsentStore(), 'ensureScope').mockResolvedValue(
        'account-a/workspace-a',
      )
    }

    beforeEach(() => {
      sessionStorage.clear()
      localStorage.clear()
      vi.mocked(useAuthDialogs().showSignInDialog).mockReset()
      telemetry.trackAgentConsentResolved.mockReset()
      reportError.mockReset()
    })

    it('keeps the held draft while the sign-in dialog is open', async () => {
      signedOut()
      holdDraft('make it blue')
      vi.mocked(useAuthDialogs().showSignInDialog).mockReturnValueOnce(
        new Promise(() => {}),
      )

      void useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      await vi.waitFor(() =>
        expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce(),
      )

      expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toEqual({
        draft: 'make it blue',
        savedAt: expect.any(Number),
      })
    })

    it('keeps the held text without the blank space a dropped reference leaves', async () => {
      signedOut()
      holdDraft('  raise the steps on this node')
      vi.mocked(useAuthDialogs().showSignInDialog).mockReturnValueOnce(
        new Promise(() => {}),
      )

      void useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      await vi.waitFor(() =>
        expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce(),
      )

      expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toMatchObject({
        draft: 'raise the steps on this node',
      })
    })

    it('keeps nothing when the signed-out card is rejected', async () => {
      signedOut()
      holdDraft('make it blue')

      const request = useAgentConsent().withConsent('first_message', vi.fn())
      const dialog = await waitForConsentDialog()
      ;(dialog.contentProps.onReject as () => void)()
      await request

      expect(useAuthDialogs().showSignInDialog).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
    })

    it('clears the held draft when sign-in completes in the page', async () => {
      const account = ref<{ id: string } | null>(null)
      useCurrentUser().isLoggedIn = computed(() => false)
      useCurrentUser().resolvedUserInfo = computed(() => account.value)
      vi.mocked(useAuthDialogs().showSignInDialog).mockImplementationOnce(
        async () => {
          account.value = { id: 'account-a' }
          return true
        },
      )
      scopeResolves()
      vi.spyOn(useAgentConsentStore(), 'accept').mockResolvedValueOnce(true)

      const request = useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      await request

      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
    })

    it('clears the held draft when sign-in fails in the page', async () => {
      signedOut()
      vi.mocked(useAuthDialogs().showSignInDialog).mockRejectedValueOnce(
        new Error('Sign-in chunk could not load'),
      )

      const request = useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      const retryCard = await vi.waitFor(() => {
        const open = useDialogStore().dialogStack[0]
        expect(open.contentProps.error).toBe('signIn')
        return open
      })

      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
      dismissConsent(retryCard)
      await request
    })

    it('keeps the held draft when the sign-in dialog is closed, since a browser sign-in may still finish and reload', async () => {
      signedOut()
      holdDraft('make it blue')
      vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValueOnce(false)
      const accept = vi.spyOn(useAgentConsentStore(), 'accept')

      const request = useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      await request

      expect(accept).not.toHaveBeenCalled()
      expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toMatchObject({
        draft: 'make it blue',
      })
    })

    it('drops a kept accept when a later signed-out card is skipped', async () => {
      signedOut()
      holdDraft('make it blue')
      vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValueOnce(false)
      const accept = vi.spyOn(useAgentConsentStore(), 'accept')
      const first = useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      await first

      const second = useAgentConsent().withConsent('first_message', vi.fn())
      const card = await waitForConsentDialog()
      ;(card.contentProps.onReject as () => void)()
      await second

      expect(accept).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
    })

    it('leaves a newer Agree in place when an older sign-in dialog was closed first', async () => {
      signedOut()
      holdDraft('first message')
      vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValueOnce(false)
      const first = useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      await first

      holdDraft('second message')
      const secondSignIn = deferred<boolean>()
      vi.mocked(useAuthDialogs().showSignInDialog).mockReturnValueOnce(
        secondSignIn.promise,
      )
      void useAgentConsent().withConsent('first_message', vi.fn())
      await startConsent()
      await vi.waitFor(() =>
        expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledTimes(2),
      )
      await setImmediate()

      expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toMatchObject({
        draft: 'second message',
      })
    })

    it.for(['reject', 'dismiss'] as const)(
      'drops a kept accept when a later card is answered with %s',
      async (answer) => {
        signedIn()
        sessionStorage.setItem(
          PENDING_KEY,
          JSON.stringify({ draft: 'make it blue', savedAt: Date.now() }),
        )

        const request = useAgentConsent().withConsent('first_message', vi.fn())
        const dialog = await waitForConsentDialog()
        await renderConsentCard(dialog)
        if (answer === 'reject') (dialog.contentProps.onReject as () => void)()
        else (dialog.dialogComponentProps.onClose as () => void)()
        await request

        expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
      },
    )

    const ERROR_CONTEXT: AgentErrorContext = {
      scope: 'card',
      count: 1,
      label: 'Missing media',
      severity: 'warning',
      problems: [{ category: 'missing_media', message: 'image missing' }],
      workflowPath: 'workflows/errored.json',
    }

    it('keeps the Ask agent error context with the Agree while the sign-in dialog is open', async () => {
      signedOut()
      vi.mocked(useAuthDialogs().showSignInDialog).mockReturnValueOnce(
        new Promise(() => {}),
      )

      void useAgentConsent().withConsent('button_click', vi.fn(), {
        errorContext: ERROR_CONTEXT,
      })
      await startConsent()
      await vi.waitFor(() =>
        expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce(),
      )

      expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toEqual({
        draft: '',
        errorContext: ERROR_CONTEXT,
        savedAt: expect.any(Number),
      })
    })

    it('keeps the draft alone when the error context does not fit in storage', async () => {
      signedOut()
      holdDraft('make it blue')
      vi.mocked(useAuthDialogs().showSignInDialog).mockReturnValueOnce(
        new Promise(() => {}),
      )
      const setItem = sessionStorage.setItem.bind(sessionStorage)
      const write = vi
        .spyOn(sessionStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (value.includes('errorContext'))
            throw new DOMException('full', 'QuotaExceededError')
          setItem(key, value)
        })

      void useAgentConsent().withConsent('button_click', vi.fn(), {
        errorContext: ERROR_CONTEXT,
      })
      await startConsent()
      await vi.waitFor(() =>
        expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce(),
      )
      write.mockRestore()

      expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toEqual({
        draft: 'make it blue',
        savedAt: expect.any(Number),
      })
    })

    function restoredWorkflow() {
      const active = ref<ComfyWorkflow | null>(null)
      Object.defineProperty(useWorkflowStore(), 'activeWorkflow', {
        configurable: true,
        get: () => active.value,
      })
      return {
        restore: () =>
          (active.value = createMockLoadedWorkflow({
            path: 'workflows/errored.json',
          })),
      }
    }

    function consentSaves() {
      fetchWithUnifiedRemint.mockImplementation(
        async (_url: string, init: RequestInit) =>
          init.method === 'POST' ? savedResponse() : settingResponse(false),
      )
    }

    it('opens the chat with the error chip once the post-reload save succeeds', async () => {
      signedIn()
      consentSaves()
      restoredWorkflow().restore()
      const panel = useAgentPanelStore()

      await useAgentConsent().resumeAcceptAfterReload({
        draft: '',
        errorContext: ERROR_CONTEXT,
      })

      expect(panel.isOpen).toBe(true)
      expect(panel.view).toEqual({ screen: 'chat' })
      expect(panel.pendingErrorContext).toEqual(ERROR_CONTEXT)
    })

    it('holds the error chip until the errored workflow is restored when consent saves first', async () => {
      signedIn()
      consentSaves()
      const workflow = restoredWorkflow()
      const panel = useAgentPanelStore()

      const resume = useAgentConsent().resumeAcceptAfterReload({
        draft: '',
        errorContext: ERROR_CONTEXT,
      })
      await vi.waitFor(() => expect(useAgentConsentStore().accepted).toBe(true))
      await setImmediate()
      expect(panel.isOpen).toBe(false)
      expect(panel.pendingErrorContext).toBeNull()

      workflow.restore()
      await resume

      expect(panel.isOpen).toBe(true)
      expect(panel.pendingErrorContext).toEqual(ERROR_CONTEXT)
    })

    it('drops the error chip and the draft when another account takes over while the workflow restores', async () => {
      signedIn()
      const userId = ref('account-a')
      useCurrentUser().resolvedUserInfo = computed(() => ({
        id: userId.value,
      }))
      consentSaves()
      const workflow = restoredWorkflow()
      const panel = useAgentPanelStore()
      const consentStore = useAgentConsentStore()

      const resume = useAgentConsent().resumeAcceptAfterReload({
        draft: 'make it blue',
        errorContext: ERROR_CONTEXT,
      })
      await vi.waitFor(() => expect(consentStore.accepted).toBe(true))

      userId.value = 'account-b'
      await consentStore.accept()
      expect(consentStore.accepted).toBe(true)
      workflow.restore()
      await resume

      expect(panel.isOpen).toBe(false)
      expect(panel.pendingErrorContext).toBeNull()
      expect(useAgentComposerStore().draft).toBe('')
    })

    it('leaves the panel closed and drops the error chip when the post-reload save fails', async () => {
      signedIn()
      scopeResolves()
      vi.spyOn(useAgentConsentStore(), 'accept').mockRejectedValueOnce(
        new Error('save failed'),
      )
      const panel = useAgentPanelStore()

      await useAgentConsent().resumeAcceptAfterReload({
        draft: '',
        errorContext: ERROR_CONTEXT,
      })

      expect(panel.isOpen).toBe(false)
      expect(panel.pendingErrorContext).toBeNull()
    })

    it('saves consent once after the reload and then restores the draft', async () => {
      signedIn()
      scopeResolves()
      let finishSave = (_saved: boolean) => {}
      const accept = vi
        .spyOn(useAgentConsentStore(), 'accept')
        .mockReturnValueOnce(new Promise((resolve) => (finishSave = resolve)))

      const resume = useAgentConsent().resumeAcceptAfterReload({
        draft: 'make it blue',
      })
      await vi.waitFor(() => expect(accept).toHaveBeenCalledOnce())
      expect(useAgentComposerStore().draft).toBe('')

      finishSave(true)
      await resume
      expect(accept).toHaveBeenCalledExactlyOnceWith('account-a/workspace-a')
      expect(telemetry.trackAgentConsentResolved.mock.calls).toEqual([
        [{ decision: 'accepted', save_error_shown: false }],
      ])
      expect(useAgentComposerStore().draft).toBe('make it blue')
      expect(useAgentComposerStore().gateHold).toBeNull()
    })

    it.for([
      {
        composer: 'text',
        fill: () => useAgentComposerStore().setText('something newer'),
      },
      {
        composer: 'a reference',
        fill: () => {
          const composer = useAgentComposerStore()
          composer.setSkillScope('scope')
          composer.restorePrompt({
            text: '',
            references: [
              {
                kind: 'skill',
                name: 'portrait',
                description: '',
                scope: 'scope',
                textOffset: 0,
              },
            ],
          })
          expect(composer.prompt.references).toHaveLength(1)
        },
      },
      {
        composer: 'an attachment',
        fill: () =>
          useAgentComposerStore().addAttachment({
            id: 'image',
            name: 'source.png',
            ref: 'source.png',
          }),
      },
    ])(
      'does not overwrite $composer already in the composer',
      async ({ fill }) => {
        signedIn()
        fill()
        const before = useAgentComposerStore().prompt
        const attachmentsBefore = useAgentComposerStore().attachments
        scopeResolves()
        vi.spyOn(useAgentConsentStore(), 'accept').mockResolvedValueOnce(true)

        await useAgentConsent().resumeAcceptAfterReload({
          draft: 'make it blue',
        })

        expect(useAgentComposerStore().prompt).toEqual(before)
        expect(useAgentComposerStore().attachments).toEqual(attachmentsBefore)
        expect(useAgentConsentStore().accept).toHaveBeenCalledOnce()
      },
    )

    it('reports a failed save after the reload and still restores the draft', async () => {
      signedIn()
      scopeResolves()
      const error = new Error('save failed')
      vi.spyOn(useAgentConsentStore(), 'accept').mockRejectedValueOnce(error)

      await useAgentConsent().resumeAcceptAfterReload({
        draft: 'make it blue',
      })

      expect(reportError).toHaveBeenCalledWith(error, {
        surface: 'agent',
        errorType: 'agent_consent_setting_write_failure',
      })
      expect(useAgentComposerStore().draft).toBe('make it blue')
    })

    it('after a failed post-reload save, asks once on the next Send and saves once on Agree', async () => {
      signedIn()
      let posts = 0
      fetchWithUnifiedRemint.mockImplementation(
        async (_url: string, init: RequestInit) => {
          if (init.method !== 'POST') return settingResponse(false)
          posts += 1
          return posts === 1
            ? new Response(null, { status: 500 })
            : savedResponse()
        },
      )

      await useAgentConsent().resumeAcceptAfterReload({
        draft: 'make it blue',
      })
      expect(useAgentConsentStore().accepted).toBe(false)
      expect(useAgentComposerStore().draft).toBe('make it blue')

      const onSend = vi.fn()
      const request = useAgentConsent().withConsent('first_message', onSend)
      await startConsent()
      await request

      expect(onSend).toHaveBeenCalledOnce()
      expect(posts).toBe(2)
      expect(useDialogStore().dialogStack).toHaveLength(0)
    })

    it('holds a Send made during the post-reload save until it settles, without a card', async () => {
      signedIn()
      const save = deferred<Response>()
      fetchWithUnifiedRemint.mockImplementation(
        async (_url: string, init: RequestInit) =>
          init.method === 'POST' ? save.promise : settingResponse(false),
      )
      const resume = useAgentConsent().resumeAcceptAfterReload({
        draft: 'old draft',
      })
      await vi.waitFor(() =>
        expect(fetchWithUnifiedRemint).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ method: 'POST' }),
          false,
        ),
      )

      holdDraft('newer message')
      const onSend = vi.fn()
      const request = useAgentConsent().withConsent('first_message', onSend)
      await setImmediate()
      expect(useDialogStore().dialogStack).toHaveLength(0)
      expect(onSend).not.toHaveBeenCalled()

      save.resolve(savedResponse())
      await Promise.all([resume, request])

      expect(onSend).toHaveBeenCalledOnce()
      expect(useDialogStore().dialogStack).toHaveLength(0)
      expect(useAgentComposerStore().draft).toBe('')
    })

    it('reads only the send held by the composer gate, ignoring pending sends in other chats', async () => {
      signedOut()
      useAgentConversationStore().startPendingSend({
        clientMessageId: 'cm-other-chat',
        origin: { kind: 'thread', threadId: 'th-other' },
        text: 'other chat message',
        attachments: [],
        tags: [],
        workflowReferences: [],
      })
      holdDraft('this gate message')
      let resolveSignIn: (signedIn: boolean) => void = () => {}
      vi.mocked(useAuthDialogs().showSignInDialog).mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          resolveSignIn = resolve
        }),
      )

      const request = useAgentConsent().withConsent('first_message', vi.fn())
      try {
        await startConsent()
        await vi.waitFor(() =>
          expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce(),
        )

        expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toMatchObject({
          draft: 'this gate message',
        })
      } finally {
        resolveSignIn(false)
        await request
      }
    })
  })
})
