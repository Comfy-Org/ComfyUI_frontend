import { fromPartial } from '@total-typescript/shoehorn'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import axios from 'axios'
import { ConfigProvider } from 'reka-ui'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import enCommands from '@/locales/en/commands.json' with { type: 'json' }
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useReleaseStore } from '@/platform/updates/common/releaseStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { api } from '@/scripts/api'

import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { useTelemetry } from '@comfyorg/telemetry'
import type { TelemetryDispatcher } from '@comfyorg/telemetry/types'

import HelpCenterMenuContent from './HelpCenterMenuContent.vue'

beforeEach(() => {
  managerState.isNewManagerUI.value = false
  useManagerState().isNewManagerUI = computed(
    () => managerState.isNewManagerUI.value
  )
  vi.mocked(useCommandStore().execute).mockResolvedValue(undefined)
  vi.mocked(useReleaseStore().fetchReleases).mockResolvedValue(undefined)
})

const distribution = vi.hoisted(() => ({
  isCloud: false,
  isDesktop: false,
  isNightly: false
}))

const managerState = vi.hoisted(() => ({ isNewManagerUI: { value: false } }))
const consent = vi.hoisted(() => ({
  withConsent: async (_trigger: string, onAccept: () => void) => onAccept()
}))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  get isDesktop() {
    return distribution.isDesktop
  },
  get isNightly() {
    return distribution.isNightly
  }
}))

vi.mock(import('@comfyorg/telemetry'))
vi.mock<unknown>(
  import('@/workbench/extensions/agent/composables/agent/useAgentConsent'),
  () => ({
    useAgentConsent: () => ({
      withConsent: (trigger: string, onAccept: () => void) =>
        consent.withConsent(trigger, onAccept)
    })
  })
)

function mockTelemetry() {
  const telemetry = {
    trackAgentPanelOpened: vi.fn(),
    trackHelpResourceClicked: vi.fn(),
    trackHelpCenterOpened: vi.fn(),
    trackHelpCenterClosed: vi.fn()
  }
  vi.mocked(useTelemetry).mockReturnValue(
    fromPartial<TelemetryDispatcher>(telemetry)
  )
  return telemetry
}

vi.mock<unknown>(import('@/utils/envUtil'), () => ({
  electronAPI: () => null
}))

vi.mock<unknown>(
  import('@/platform/customNodes/manager/composables/useConflictAcknowledgment'),

  () => ({
    useConflictAcknowledgment: () => ({ shouldShowRedDot: { value: false } })
  })
)

vi.mock(
  import('@/platform/customNodes/manager/composables/dialogs/useManagerDialog')
)
vi.mock(import('@/platform/customNodes/manager/composables/useManagerState'))

function renderComponent() {
  const user = userEvent.setup()
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { ...enMessages, commands: enCommands } }
  })

  const result = render(HelpCenterMenuContent, {
    global: {
      plugins: [i18n]
    }
  })

  return { user, ...result }
}

describe('HelpCenterMenuContent feedback item', () => {
  let openSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    distribution.isCloud = false
    distribution.isDesktop = false
    distribution.isNightly = false
    openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
  })

  it('opens the Typeform survey tagged with help-center source on Cloud', async () => {
    distribution.isCloud = true
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Give Feedback' }))

    expect(openSpy).toHaveBeenCalledWith(
      'https://form.typeform.com/to/q7azbWPi#distribution=ccloud&source=help-center',
      '_blank',
      'noopener,noreferrer'
    )
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('opens the Typeform survey tagged with help-center source on Nightly', async () => {
    distribution.isNightly = true
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Give Feedback' }))

    expect(openSpy).toHaveBeenCalledWith(
      'https://form.typeform.com/to/q7azbWPi#distribution=oss-nightly&source=help-center',
      '_blank',
      'noopener,noreferrer'
    )
    expect(useCommandStore().execute).not.toHaveBeenCalled()
  })

  it('falls back to Comfy.ContactSupport on OSS builds', async () => {
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Give Feedback' }))

    expect(openSpy).not.toHaveBeenCalled()
    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.ContactSupport'
    )
  })
})

describe('HelpCenterMenuContent system status item', () => {
  let openSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    distribution.isCloud = false
    distribution.isDesktop = false
    distribution.isNightly = false
    openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
  })

  it('opens the status page on Cloud', async () => {
    distribution.isCloud = true
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'System Status' }))

    expect(openSpy).toHaveBeenCalledWith(
      'https://status.comfy.org/',
      '_blank',
      'noopener,noreferrer'
    )
  })

  it('is hidden outside Cloud', () => {
    renderComponent()

    expect(screen.queryByRole('menuitem', { name: 'System Status' })).toBeNull()
  })
})

describe('HelpCenterMenuContent onboarding replay', () => {
  it('keeps the submenu in its configured overlay owner', async () => {
    useSettingStore().settingValues['Comfy.DevMode'] = true
    const user = userEvent.setup()
    render(
      {
        components: { ConfigProvider, HelpCenterMenuContent },
        setup: () => ({ owner: ref<HTMLElement>() }),
        template: `
        <section ref="owner" aria-label="Help owner" />
        <ConfigProvider v-if="owner" :teleport-to="owner">
          <HelpCenterMenuContent />
        </ConfigProvider>
      `
      },
      {
        global: {
          plugins: [
            createI18n({
              legacy: false,
              locale: 'en',
              messages: { en: { ...enMessages, commands: enCommands } }
            })
          ]
        }
      }
    )

    await user.hover(await screen.findByRole('menuitem', { name: 'More...' }))
    expect(screen.getByRole('region', { name: 'Help owner' })).toContainElement(
      await screen.findByRole('menuitem', { name: 'Replay Onboarding' })
    )
  })

  it('is hidden outside developer mode', async () => {
    distribution.isDesktop = true
    useSettingStore().settingValues['Comfy.DevMode'] = false
    const { user } = renderComponent()

    await user.hover(screen.getByRole('menuitem', { name: 'More...' }))

    expect(
      screen.queryByRole('menuitem', { name: 'Replay Onboarding' })
    ).toBeNull()
  })

  it('runs the replay command and closes the help center', async () => {
    useSettingStore().settingValues['Comfy.DevMode'] = true
    const { user, emitted } = renderComponent()

    await user.hover(screen.getByRole('menuitem', { name: 'More...' }))
    await user.click(
      screen.getByRole('menuitem', { name: 'Replay Onboarding' })
    )

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.Onboarding.Replay'
    )
    expect(emitted().close).toHaveLength(1)
  })
})

describe('HelpCenterMenuContent ComfyUI update', () => {
  beforeEach(() => {
    distribution.isCloud = false
    distribution.isDesktop = false
    managerState.isNewManagerUI.value = true
  })

  async function startUpdate() {
    const previousClientId = api.clientId
    api.clientId = 'test-client'
    onTestFinished(() => {
      api.clientId = previousClientId
    })
    const request = vi
      .spyOn(axios.Axios.prototype, 'request')
      .mockResolvedValue({ data: '' })
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Update ComfyUI' }))
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'post', url: 'manager/queue/start' })
      )
    })

    const params: unknown = request.mock.calls.find(
      ([config]) => config.url === 'manager/queue/update_comfyui'
    )?.[0].params
    expect(params).toEqual(
      expect.objectContaining({ is_stable: true, ui_id: expect.any(String) })
    )
    const taskId =
      params instanceof Object && 'ui_id' in params ? String(params.ui_id) : ''
    return { request, taskId }
  }

  function finishUpdateTask(
    taskId: string,
    result: string,
    status_str: 'success' | 'error' | 'skip'
  ) {
    const status = {
      status_str,
      completed: true,
      messages: status_str === 'error' ? [result] : []
    }
    const timestamp = new Date().toISOString()
    api.dispatchCustomEvent('cm-task-completed', {
      ui_id: taskId,
      kind: 'update-comfyui',
      result,
      status,
      timestamp,
      state: {
        history: {
          [taskId]: {
            ui_id: taskId,
            client_id: 'test-client',
            kind: 'update-comfyui',
            timestamp,
            result,
            status
          }
        },
        running_queue: [],
        pending_queue: [],
        installed_packs: {}
      }
    })
  }

  it.for(['error', 'success'] as const)(
    'restarts ComfyUI only after the update task, sent with status %s, reports that it updated',
    async (status) => {
      const { request, taskId } = await startUpdate()

      expect(request).not.toHaveBeenCalledWith(
        expect.objectContaining({ url: 'manager/reboot' })
      )
      expect(useToast().toasts).not.toContainEqual(
        expect.objectContaining({ kind: 'success' })
      )

      finishUpdateTask(taskId, 'success-stable-v0.3.60', status)

      await waitFor(() => {
        expect(request).toHaveBeenCalledWith(
          expect.objectContaining({ method: 'post', url: 'manager/reboot' })
        )
      })
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'success',
          description: 'ComfyUI has been updated. Rebooting...'
        })
      )
      expect(useToast().toasts).not.toContainEqual(
        expect.objectContaining({ kind: 'error' })
      )
    }
  )

  it.for([
    {
      outcome: 'already up to date',
      finish: (taskId: string) => finishUpdateTask(taskId, 'skip', 'skip'),
      toast: {
        kind: 'info',
        description: 'ComfyUI is already up to date.'
      }
    },
    {
      outcome: 'failed',
      finish: (taskId: string) =>
        finishUpdateTask(
          taskId,
          "An error occurred while updating 'comfyui'.",
          'error'
        ),
      toast: {
        kind: 'error',
        description: expect.stringContaining(
          "An error occurred while updating 'comfyui'."
        )
      }
    },
    {
      outcome: 'unknown after the connection dropped',
      finish: () => api.dispatchCustomEvent('reconnecting'),
      toast: {
        kind: 'error',
        description: expect.stringContaining('connection')
      }
    }
  ])(
    'tells the user the update is $outcome without restarting',
    async ({ finish, toast }) => {
      const { request, taskId } = await startUpdate()

      finish(taskId)

      await waitFor(() => {
        expect(useToast().toasts).toContainEqual(expect.objectContaining(toast))
      })
      expect(request).not.toHaveBeenCalledWith(
        expect.objectContaining({ url: 'manager/reboot' })
      )
      expect(useToast().toasts).not.toContainEqual(
        expect.objectContaining({ kind: 'success' })
      )
    }
  )

  it('tells the user the outcome is unknown when the connection drops before the queue has answered', async () => {
    const request = vi
      .spyOn(axios.Axios.prototype, 'request')
      .mockImplementation(async (config) => {
        if (config.url === 'manager/queue/start')
          api.dispatchCustomEvent('reconnecting')
        return { data: '' }
      })
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Update ComfyUI' }))

    await waitFor(() => {
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          description: expect.stringContaining('connection')
        })
      )
    })
    expect(request).not.toHaveBeenCalledWith(
      expect.objectContaining({ url: 'manager/reboot' })
    )
  })

  it.for([
    { name: 'submission', url: 'manager/queue/update_comfyui' },
    { name: 'queue startup', url: 'manager/queue/start' }
  ])('reports $name failure without rebooting', async ({ url }) => {
    const request = vi
      .spyOn(axios.Axios.prototype, 'request')
      .mockImplementation(async (config) => {
        if (config.url === url) throw new Error('Update request rejected')
        return { data: '' }
      })
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Update ComfyUI' }))

    await waitFor(() => {
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          description: expect.stringContaining('Update request rejected')
        })
      )
    })
    expect(request).not.toHaveBeenCalledWith(
      expect.objectContaining({ url: 'manager/reboot' })
    )
    expect(useToast().toasts).not.toContainEqual(
      expect.objectContaining({ kind: 'success' })
    )
  })
})

describe('HelpCenterMenuContent ask agent item', () => {
  beforeEach(() => {
    distribution.isCloud = false
    useAgentPanelStore().enabled = true
  })

  it('sits between Give Feedback and Help & Support', () => {
    renderComponent()

    const labels = screen
      .getAllByRole('menuitem')
      .map((item) => item.textContent.trim())
      .slice(0, 3)
    expect(labels).toEqual(['Give Feedback', 'Ask agent', 'Help & Support'])
  })

  it('separates the agent group from the rest with a divider after Help & Support', () => {
    renderComponent()

    const items = screen.getAllByRole('menuitem')
    const help = items.findIndex(
      (item) => item.textContent.trim() === 'Help & Support'
    )
    const separator = screen.getByRole('separator')
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

    expect(follows(items[help], separator)).toBe(true)
    expect(follows(separator, items[help + 1])).toBe(true)
  })

  it('opens the agent panel from the help center and closes the menu', async () => {
    const telemetry = mockTelemetry()
    const { user, emitted } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Ask agent' }))

    expect(useAgentPanelStore().isVisible).toBe(true)
    expect(telemetry.trackAgentPanelOpened).toHaveBeenCalledWith({
      source: 'help_center'
    })
    expect(telemetry.trackHelpResourceClicked).toHaveBeenCalledWith({
      resource_type: 'agent',
      is_external: false,
      source: 'help_center'
    })
    expect(emitted('close')).toHaveLength(1)
  })

  it('closes the menu before the consent dialog shows', async () => {
    vi.spyOn(consent, 'withConsent').mockReturnValueOnce(new Promise(() => {}))
    const { user, emitted } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Ask agent' }))

    expect(emitted('close')).toHaveLength(1)
  })

  it('still opens the panel after the closed menu unmounts', async () => {
    vi.spyOn(consent, 'withConsent').mockImplementationOnce(
      async (_trigger, onAccept) => {
        await nextTick()
        await nextTick()
        onAccept()
      }
    )
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { ...enMessages, commands: enCommands } }
    })
    const Host = defineComponent({
      setup() {
        const open = ref(true)
        return () =>
          open.value
            ? h(HelpCenterMenuContent, { onClose: () => (open.value = false) })
            : null
      }
    })
    render(Host, { global: { plugins: [i18n] } })

    await userEvent.click(screen.getByRole('menuitem', { name: 'Ask agent' }))

    await waitFor(() => expect(useAgentPanelStore().isVisible).toBe(true))
  })

  it('switches an open panel back to the chat', async () => {
    const panel = useAgentPanelStore()
    panel.open('topbar_button')
    panel.view = { screen: 'skills' }
    const { user } = renderComponent()

    await user.click(screen.getByRole('menuitem', { name: 'Ask agent' }))

    expect(panel.view).toEqual({ screen: 'chat' })
  })

  it.for([
    { name: 'on Cloud', isCloud: true, enabled: true },
    { name: 'when the agent is off', isCloud: false, enabled: false }
  ])('is hidden $name', ({ isCloud, enabled }) => {
    distribution.isCloud = isCloud
    useAgentPanelStore().enabled = enabled
    renderComponent()

    expect(
      screen.queryByRole('menuitem', { name: 'Ask agent' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })
})
