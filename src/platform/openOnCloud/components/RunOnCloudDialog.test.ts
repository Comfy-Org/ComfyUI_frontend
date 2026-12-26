import { useTelemetry } from '@comfyorg/telemetry'
import type { RunOnCloudTelemetryEvent } from '@comfyorg/telemetry/types'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  saveAskBeforeCloudCheck,
  skipsCloudCheckQuestion,
} from '@/platform/openOnCloud/cloudCheckConsent'
import { checkCloudCompatibility } from '@/platform/openOnCloud/cloudCompatibilityApi'
import type { CloudWorkflowVerdict } from '@/platform/openOnCloud/cloudWorkflowCheck'
import RunOnCloudDialog from '@/platform/openOnCloud/components/RunOnCloudDialog.vue'
import { useCloudWorkflowCheckStore } from '@/platform/openOnCloud/stores/cloudWorkflowCheckStore'
import { useLocalModelUploadStore } from '@/platform/openOnCloud/stores/localModelUploadStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { testI18n } from '@/utils/__tests__/testI18n'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/platform/openOnCloud/cloudCompatibilityApi'))
vi.mock(import('@/platform/openOnCloud/cloudCheckConsent'))

describe('Run on Cloud dialog', () => {
  it('dismisses an upload recovery dialog when the workspace changes', async () => {
    const workspaces = useTeamWorkspaceStore()
    Object.assign(workspaces, { activeWorkspaceId: 'ws-upload' })
    const uploads = useLocalModelUploadStore()
    const models = [{ name: 'model.safetensors', folder: 'loras' }]
    uploads.upload = { phase: 'failed', reason: 'storagePending', models }
    uploads.retryBatches = [models]
    vi.spyOn(uploads, 'canFinish').mockReturnValue(true)
    const { emitted } = render(RunOnCloudDialog, {
      props: { uploadBatch: { models, owner: uploads.owner } },
      global: { stubs: { MissingModelsCard: true } },
    })
    expect(emitted().dismiss).toBeUndefined()

    Object.assign(workspaces, { activeWorkspaceId: 'ws-next' })
    await nextTick()

    expect(emitted().dismiss).toEqual([[]])
  })

  it.for<{
    name: string
    signedIn: boolean
    verdict: CloudWorkflowVerdict
    properties: RunOnCloudTelemetryEvent['properties']
  }>([
    {
      name: 'Open on Comfy Cloud to a signed-in person',
      signedIn: true,
      verdict: { kind: 'canOpen' },
      properties: {
        state: 'ready',
        source: 'cloud_button',
        correlation_id: expect.any(String),
        asks_to_sign_in: false,
        unchecked_input_count: 0,
      },
    },
    {
      name: 'Open on Comfy Cloud with a linked model it could not check',
      signedIn: true,
      verdict: {
        kind: 'canOpen',
        uncheckedInputs: [
          { nodeType: 'CheckpointLoaderSimple', input: 'ckpt_name' },
        ],
      },
      properties: {
        state: 'ready',
        source: 'cloud_button',
        correlation_id: expect.any(String),
        asks_to_sign_in: false,
        unchecked_input_count: 1,
      },
    },
    {
      name: 'Open on Comfy Cloud with its sign-in request',
      signedIn: false,
      verdict: { kind: 'canOpen' },
      properties: {
        state: 'ready',
        source: 'cloud_button',
        correlation_id: expect.any(String),
        asks_to_sign_in: true,
        unchecked_input_count: 0,
      },
    },
    {
      name: 'Deploy your setup for missing node packs',
      signedIn: true,
      verdict: {
        kind: 'missing',
        gaps: {
          nodePacks: ['rgthree-comfy'],
          models: [{ name: 'add-detail-xl.safetensors', folder: 'loras' }],
        },
      },
      properties: {
        state: 'deploy_setup',
        source: 'cloud_button',
        correlation_id: expect.any(String),
      },
    },
    {
      name: 'the missing models',
      signedIn: true,
      verdict: {
        kind: 'missing',
        gaps: {
          nodePacks: [],
          models: [
            { name: 'add-detail-xl.safetensors', folder: 'loras' },
            { name: 'juggernautXL_v9.safetensors', folder: 'checkpoints' },
          ],
        },
      },
      properties: {
        state: 'missing_models',
        source: 'cloud_button',
        correlation_id: expect.any(String),
        missing_model_count: 2,
      },
    },
  ])(
    'reports showing $name once',
    async ({ signedIn, verdict, properties }) => {
      useCurrentUser().isLoggedIn = computed(() => signedIn)
      vi.mocked(checkCloudCompatibility).mockResolvedValue(verdict)
      await useCloudWorkflowCheckStore().check()

      render(RunOnCloudDialog, {
        global: {
          plugins: [testI18n],
          stubs: {
            DeploySetupCard: true,
            MissingModelsCard: true,
            RunOnCloudCard: true,
          },
        },
      })

      expect(
        useTelemetry()?.trackRunOnCloudEvent,
      ).toHaveBeenCalledExactlyOnceWith({
        name: 'app:run_on_cloud_dialog_shown',
        properties,
      })
    },
  )

  describe('when it closes', () => {
    const CardThatOpens = defineComponent({
      emits: ['done', 'dismiss'],
      setup:
        (_, { emit }) =>
        () => [
          h('button', { onClick: () => emit('done') }, 'Open'),
          h('button', { onClick: () => emit('dismiss') }, 'Close'),
        ],
    })

    function closedEvent() {
      return vi
        .mocked(useTelemetry()!.trackRunOnCloudEvent)
        .mock.calls.map(([event]) => event)
        .filter(({ name }) => name === 'app:run_on_cloud_dialog_closed')
    }

    async function renderAnswered() {
      useCurrentUser().isLoggedIn = computed(() => true)
      vi.mocked(checkCloudCompatibility).mockResolvedValue({ kind: 'canOpen' })
      await useCloudWorkflowCheckStore().check()
      return render(RunOnCloudDialog, {
        global: {
          plugins: [testI18n],
          stubs: { RunOnCloudCard: CardThatOpens },
        },
      })
    }

    it('reports the state it showed and that a card opened something', async () => {
      const view = await renderAnswered()
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Open' }))

      view.unmount()

      expect(closedEvent()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_closed',
          properties: {
            source: 'cloud_button',
            state: 'ready',
            outcome: 'done',
            correlation_id: expect.any(String),
          },
        },
      ])
    })

    it('reports a close with no action', async () => {
      const view = await renderAnswered()

      view.unmount()

      expect(closedEvent()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_closed',
          properties: {
            source: 'cloud_button',
            state: 'ready',
            outcome: 'closed',
            correlation_id: expect.any(String),
          },
        },
      ])
    })

    it('reports that the user closed it from the card', async () => {
      const view = await renderAnswered()
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Close' }))

      view.unmount()

      expect(closedEvent()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_closed',
          properties: {
            source: 'cloud_button',
            state: 'ready',
            outcome: 'dismissed',
            correlation_id: expect.any(String),
          },
        },
      ])
    })

    it('reports the screen it showed when the check resets before it closes', async () => {
      const view = await renderAnswered()
      useCloudWorkflowCheckStore().invalidate()
      await nextTick()

      view.unmount()

      expect(closedEvent()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_closed',
          properties: {
            source: 'cloud_button',
            state: 'ready',
            outcome: 'closed',
            correlation_id: expect.any(String),
          },
        },
      ])
    })

    it('reports a close on the question before the check', () => {
      const view = render(RunOnCloudDialog, {
        props: { requestCheck: () => false },
        global: { plugins: [testI18n], stubs: { RunOnCloudCard: true } },
      })

      view.unmount()

      expect(closedEvent()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_closed',
          properties: {
            source: 'cloud_button',
            state: 'consent',
            outcome: 'closed',
            correlation_id: expect.any(String),
          },
        },
      ])
    })
  })

  describe('before the check', () => {
    const ConsentCard = defineComponent({
      emits: ['check'],
      setup:
        (_, { emit }) =>
        () => [
          h('button', { onClick: () => emit('check', false) }, 'Check'),
          h('button', { onClick: () => emit('check', true) }, 'Check, no ask'),
        ],
    })

    function events() {
      return vi
        .mocked(useTelemetry()!.trackRunOnCloudEvent)
        .mock.calls.map(([event]) => event)
    }

    function renderConsent(requestCheck = vi.fn(() => true)) {
      const view = render(RunOnCloudDialog, {
        props: { requestCheck },
        global: { plugins: [testI18n], stubs: { RunOnCloudCard: ConsentCard } },
      })
      return { view, requestCheck }
    }

    it('reports the question once when it shows', async () => {
      const { view } = renderConsent()
      await view.rerender({ requestCheck: vi.fn(() => true) })
      await nextTick()

      expect(events()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_shown',
          properties: {
            state: 'consent',
            source: 'cloud_button',
            correlation_id: expect.any(String),
          },
        },
      ])
    })

    it.for([
      { button: 'Check', dontAskAgain: false },
      { button: 'Check, no ask', dontAskAgain: true },
    ])(
      "reports a $button click and whether Don't ask again was ticked",
      async ({ button, dontAskAgain }) => {
        renderConsent()

        await userEvent
          .setup()
          .click(screen.getByRole('button', { name: button }))

        expect(events()).toContainEqual({
          name: 'app:run_on_cloud_check_started',
          properties: {
            source: 'cloud_button',
            trigger: 'button',
            dont_ask_again: dontAskAgain,
            correlation_id: expect.any(String),
          },
        })
        expect(vi.mocked(saveAskBeforeCloudCheck).mock.calls).toEqual(
          dontAskAgain ? [[false]] : [],
        )
      },
    )

    it('reports one check for a second click', async () => {
      renderConsent()
      const user = userEvent.setup()

      await user.click(screen.getByRole('button', { name: 'Check' }))
      await user.click(screen.getByRole('button', { name: 'Check' }))

      expect(
        events().filter(
          ({ name }) => name === 'app:run_on_cloud_check_started',
        ),
      ).toHaveLength(1)
    })

    it('reports no check when the cloud button refuses it', async () => {
      renderConsent(vi.fn(() => false))

      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Check' }))

      expect(events().map(({ name }) => name)).not.toContain(
        'app:run_on_cloud_check_started',
      )
    })

    it("reports a check that starts on its own after Don't ask again, without the question", () => {
      vi.mocked(skipsCloudCheckQuestion).mockReturnValue(true)
      const { requestCheck } = renderConsent()

      expect(requestCheck).toHaveBeenCalledOnce()
      expect(events()).toEqual([
        {
          name: 'app:run_on_cloud_check_started',
          properties: {
            source: 'cloud_button',
            trigger: 'remembered',
            dont_ask_again: false,
            correlation_id: expect.any(String),
          },
        },
      ])
    })

    it('reports the question when a remembered check is refused', () => {
      vi.mocked(skipsCloudCheckQuestion).mockReturnValue(true)
      renderConsent(vi.fn(() => false))

      expect(events()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_shown',
          properties: {
            state: 'consent',
            source: 'cloud_button',
            correlation_id: expect.any(String),
          },
        },
      ])
    })

    it('reports no question when a remembered check is refused for an upload', () => {
      vi.mocked(skipsCloudCheckQuestion).mockReturnValue(true)
      const models = [{ name: 'model.safetensors', folder: 'loras' }]
      useLocalModelUploadStore().upload = fromAny({
        phase: 'uploading',
        models,
      })
      render(RunOnCloudDialog, {
        props: { requestCheck: () => false },
        global: {
          plugins: [testI18n],
          stubs: { RunOnCloudCard: ConsentCard, MissingModelsCard: true },
        },
      })

      expect(
        events().map(({ properties }) =>
          'state' in properties ? properties.state : undefined,
        ),
      ).toEqual(['missing_models'])
    })

    it('reports the question, the check and the close with one id', async () => {
      const { view } = renderConsent()
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Check' }))

      view.unmount()

      const ids = new Set(
        events().map(({ properties }) =>
          'correlation_id' in properties
            ? properties.correlation_id
            : undefined,
        ),
      )
      expect(events().map(({ name }) => name)).toEqual([
        'app:run_on_cloud_dialog_shown',
        'app:run_on_cloud_check_started',
        'app:run_on_cloud_dialog_closed',
      ])
      expect(ids.size).toBe(1)
      expect([...ids][0]).toEqual(expect.any(String))
    })

    it("gives the dialog's id to its Deploy on Platform card until a click uses it", async () => {
      const CardWithId = defineComponent({
        props: { initialCorrelationId: { type: String, default: undefined } },
        emits: ['platformClicked'],
        setup:
          (props, { emit }) =>
          () => [
            h('output', props.initialCorrelationId ?? 'none'),
            h('button', { onClick: () => emit('platformClicked') }, 'Deploy'),
          ],
      })
      useCurrentUser().isLoggedIn = computed(() => true)
      vi.mocked(checkCloudCompatibility).mockResolvedValue({
        kind: 'missing',
        gaps: { nodePacks: ['rgthree-comfy'], models: [] },
      })
      await useCloudWorkflowCheckStore().check()
      render(RunOnCloudDialog, {
        global: { plugins: [testI18n], stubs: { DeploySetupCard: CardWithId } },
      })

      const [shown] = events()
      expect(shown.properties).toHaveProperty('state', 'deploy_setup')
      expect(shown.properties).toHaveProperty(
        'correlation_id',
        screen.getByRole('status').textContent,
      )

      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Deploy' }))

      expect(screen.getByRole('status')).toHaveTextContent('none')
    })
  })
})
