import { useTelemetry } from '@comfyorg/telemetry'
import type { RunOnCloudTelemetryEvent } from '@comfyorg/telemetry/types'
import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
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
      global: { stubs: { MissingModelsCard: true } }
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
        asks_to_sign_in: false,
        unchecked_input_count: 0
      }
    },
    {
      name: 'Open on Comfy Cloud with a linked model it could not check',
      signedIn: true,
      verdict: {
        kind: 'canOpen',
        uncheckedInputs: [
          { nodeType: 'CheckpointLoaderSimple', input: 'ckpt_name' }
        ]
      },
      properties: {
        state: 'ready',
        source: 'cloud_button',
        asks_to_sign_in: false,
        unchecked_input_count: 1
      }
    },
    {
      name: 'Open on Comfy Cloud with its sign-in request',
      signedIn: false,
      verdict: { kind: 'canOpen' },
      properties: {
        state: 'ready',
        source: 'cloud_button',
        asks_to_sign_in: true,
        unchecked_input_count: 0
      }
    },
    {
      name: 'Deploy your setup for missing node packs',
      signedIn: true,
      verdict: {
        kind: 'missing',
        gaps: {
          nodePacks: ['rgthree-comfy'],
          models: [{ name: 'add-detail-xl.safetensors', folder: 'loras' }]
        }
      },
      properties: { state: 'deploy_setup', source: 'cloud_button' }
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
            { name: 'juggernautXL_v9.safetensors', folder: 'checkpoints' }
          ]
        }
      },
      properties: {
        state: 'missing_models',
        source: 'cloud_button',
        missing_model_count: 2
      }
    }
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
            RunOnCloudCard: true
          }
        }
      })

      expect(
        useTelemetry()?.trackRunOnCloudEvent
      ).toHaveBeenCalledExactlyOnceWith({
        name: 'app:run_on_cloud_dialog_shown',
        properties
      })
    }
  )

  describe('when it closes', () => {
    const CardThatOpens = defineComponent({
      emits: ['done', 'dismiss'],
      setup:
        (_, { emit }) =>
        () => [
          h('button', { onClick: () => emit('done') }, 'Open'),
          h('button', { onClick: () => emit('dismiss') }, 'Close')
        ]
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
          stubs: { RunOnCloudCard: CardThatOpens }
        }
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
            outcome: 'done'
          }
        }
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
            outcome: 'closed'
          }
        }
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
            outcome: 'dismissed'
          }
        }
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
            outcome: 'closed'
          }
        }
      ])
    })

    it('reports a close on the question before the check', () => {
      const view = render(RunOnCloudDialog, {
        props: { requestCheck: () => false },
        global: { plugins: [testI18n], stubs: { RunOnCloudCard: true } }
      })

      view.unmount()

      expect(closedEvent()).toEqual([
        {
          name: 'app:run_on_cloud_dialog_closed',
          properties: {
            source: 'cloud_button',
            state: 'consent',
            outcome: 'closed'
          }
        }
      ])
    })
  })
})
