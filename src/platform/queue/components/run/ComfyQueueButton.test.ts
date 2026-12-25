import type { JobListItem, JobStatus } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { Project } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import {
  createWorkspaceRunEntry,
  workspaceRunEntry,
} from '@/platform/telemetry/workspaceRunEntry'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

import ComfyQueueButton from './ComfyQueueButton.vue'
vi.mock(import('firebase/auth'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

vi.mock(import('@comfyorg/telemetry'))

const unreadyDeployment = vi.hoisted(() => ({
  reason: null as 'stopped' | 'starting' | 'failed' | 'notReady' | null,
}))
vi.mock(
  import('@/platform/workspace/composables/useUnreadyDeploymentRun'),
  async () => {
    const { computed } = await import('vue')
    return {
      useUnreadyDeploymentRun: () => ({
        isSwitcherOnScreen: computed(() => true),
        unreadyReason: computed(() => unreadyDeployment.reason),
        openSwitcherInsteadOfRun: async () => unreadyDeployment.reason !== null,
      }),
    }
  },
)

const BatchCountEditStub = {
  template: '<div data-testid="batch-count-edit" />',
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      menu: {
        run: 'Run',
        runOptions: 'Run options',
        disabledTooltip: 'Disabled tooltip',
        onChange: 'On Change',
        onChangeTooltip: 'On change tooltip',
        instant: 'Instant',
        instantTooltip: 'Instant tooltip',
        stopRunInstant: 'Stop Run (Instant)',
        stopRunInstantTooltip: 'Stop running',
        runWorkflow: 'Run workflow',
        runWorkflowFront: 'Run workflow front',
        runWorkflowMissingResources: 'Workflow contains missing resources',
      },
      deploymentSwitcher: {
        runBlocked: {
          stopped: 'This deployment is stopped. Click to switch.',
          starting: 'This deployment is starting. Click to switch.',
          failed: 'This deployment failed. Click to switch.',
          notReady: "This deployment isn't ready. Click to switch.",
        },
      },
      projects: {
        defaultRunRestricted: {
          message: 'Switch to a project',
          noProjectMessage: 'Ask to be added',
        },
      },
      subscription: {
        paymentRecovery: {
          ownerRunLabel: 'Update payment to run',
          memberRunLabel: 'Run',
          ownerRunTooltip: 'Update payment to restore this subscription',
          memberRunTooltip:
            'Ask your workspace owner to restore this subscription',
        },
      },
    },
  },
})

function createTask(id: string, status: JobStatus): TaskItemImpl {
  const job: JobListItem = {
    id,
    status,
    create_time: Date.now(),
    priority: 1,
  }

  return new TaskItemImpl(job)
}

function getQueueButtonIcon() {
  return screen.getByTestId('queue-button-icon')
}

it('runs normally without Workspace attribution before launch settles', async () => {
  const entry = createWorkspaceRunEntry()
  entry.capture(
    new URL(
      'https://cloud.comfy.org/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace',
    ),
  )
  vi.spyOn(workspaceRunEntry, 'isPending', 'get').mockImplementation(
    () => entry.isPending,
  )
  const { user } = renderQueueButton()
  const commands = useCommandStore()
  const startupWorkflow = {
    workflowId: 'startup-workflow',
    graph: new LGraph(),
    graphGeneration: 0,
  }
  const runTarget = vi.fn(() =>
    entry.forRun(startupWorkflow.workflowId, startupWorkflow.graph),
  )
  vi.mocked(commands.execute).mockImplementation(async () => {
    runTarget()
  })
  const run = screen.getByTestId('queue-button')

  expect(entry.isPending).toBe(true)
  await user.click(run)

  expect(commands.execute).toHaveBeenCalledExactlyOnceWith(
    'Comfy.QueuePrompt',
    {
      metadata: { subscribe_to_run: false, trigger_source: 'button' },
    },
  )
  expect(runTarget).toHaveReturnedWith(undefined)
  expect(entry.bind({ ...startupWorkflow, deploymentConfirmed: true })).toBe(
    true,
  )
  expect(runTarget()).toEqual({ workspace_target: 'workspace_web' })
})

it.for([
  { project: { id: 'proj-studio' }, tooltip: 'Switch to a project' },
  { project: undefined, tooltip: 'Ask to be added' },
])(
  'says "$tooltip" in a default project the member may not run in, and still takes the click',
  async ({ project, tooltip }) => {
    const store = useProjectsStore()
    vi.spyOn(store, 'isDefaultProjectRunRestricted', 'get').mockReturnValue(
      true,
    )
    vi.spyOn(store, 'runnableNamedProject', 'get').mockReturnValue(
      project as Project | undefined,
    )

    const { user } = renderQueueButton()
    const run = screen.getByTestId('queue-button')
    await user.hover(run)

    expect(await screen.findByRole('tooltip')).toHaveTextContent(tooltip)
    await user.click(run)
    expect(useCommandStore().execute).toHaveBeenCalledOnce()
  },
)

it('gives the deployment block reason ahead of the default project one', async () => {
  unreadyDeployment.reason = 'stopped'
  onTestFinished(() => {
    unreadyDeployment.reason = null
  })
  vi.spyOn(
    useProjectsStore(),
    'isDefaultProjectRunRestricted',
    'get',
  ).mockReturnValue(true)

  const { user } = renderQueueButton()
  await user.hover(screen.getByTestId('queue-button'))

  expect(await screen.findByRole('tooltip')).toHaveTextContent(
    'This deployment is stopped',
  )
})

const ROOT = toRootGraphId('7f6e5d4c-3b2a-4c1d-9e8f-7a6b5c4d3e2f')

const missingModelCandidate: MissingModelCandidate = {
  nodeId: '1',
  nodeType: 'CheckpointLoaderSimple',
  widgetName: 'ckpt_name',
  isAssetSupported: false,
  name: 'missing.safetensors',
  isMissing: true,
}

const missingMediaCandidate: MissingMediaCandidate = {
  nodeId: '2',
  nodeType: 'LoadImage',
  widgetName: 'image',
  mediaType: 'image',
  name: 'missing.png',
  isMissing: true,
}

const missingResourceCases = [
  {
    label: 'nodes',
    setMissing: () => {
      useMissingNodesErrorStore().setMissingNodeTypes(ROOT, ['MissingNode'])
    },
    clearMissing: () => {
      useMissingNodesErrorStore().setMissingNodeTypes(ROOT, [])
    },
  },
  {
    label: 'models',
    setMissing: () => {
      useMissingModelStore().setMissingModels(ROOT, [missingModelCandidate])
    },
    clearMissing: () => {
      useMissingModelStore().setMissingModels(ROOT, [])
    },
  },
  {
    label: 'media',
    setMissing: () => {
      useMissingMediaStore().setMissingMedia(ROOT, [missingMediaCandidate])
    },
    clearMissing: () => {
      useMissingMediaStore().setMissingMedia(ROOT, [])
    },
  },
]

const stubs = {
  BatchCountEdit: BatchCountEditStub,
}

function renderQueueButton(
  props: { paymentRecoveryLock?: 'owner' | 'member' } = {},
) {
  const pinia = getActivePinia()!
  const root = new LGraph()
  root.id = ROOT
  showGraphOnCanvas(root)
  vi.mocked(useCommandStore().execute).mockResolvedValue(undefined)
  const user = userEvent.setup()

  const result = render(ComfyQueueButton, {
    props,
    global: {
      plugins: [pinia, i18n],
      stubs,
    },
  })

  return { ...result, user }
}

describe('ComfyQueueButton', () => {
  it('renders the batch count control before the run button', () => {
    renderQueueButton()
    const controls = screen.getAllByTestId(/batch-count-edit|queue-button/)

    expect(controls[0]).toHaveAttribute('data-testid', 'batch-count-edit')
    expect(controls[1]).toHaveAttribute('data-testid', 'queue-button')
  })

  it.for([
    {
      paymentRecoveryLock: 'owner',
      label: 'Update payment to run',
      variant: 'subscribe',
    },
    { paymentRecoveryLock: 'member', label: 'Run', variant: 'secondary' },
  ] as const)(
    'keeps the queue group mounted for a paused $paymentRecoveryLock and blocks execution',
    async ({ paymentRecoveryLock, label, variant }) => {
      useQueueSettingsStore().mode = 'change'
      const { user, emitted } = renderQueueButton({ paymentRecoveryLock })
      const commandStore = useCommandStore()

      expect(screen.getByTestId('batch-count-edit')).toBeInTheDocument()
      const trigger = screen.getByTestId('queue-mode-menu-trigger')
      expect(trigger).toBeDisabled()
      expect(trigger).toHaveAttribute('data-variant', 'secondary')
      expect(useQueueSettingsStore().mode).toBe('disabled')
      const button = screen.getByTestId('queue-button')
      expect(button).toHaveTextContent(label)
      expect(button).toHaveAttribute('data-variant', variant)

      await user.click(button)

      expect(commandStore.execute).not.toHaveBeenCalled()
      expect(emitted()).toHaveProperty('paymentRecoveryClick')
    },
  )

  it.for(missingResourceCases)(
    'clears the warning icon when missing $label are resolved',
    async ({ setMissing, clearMissing }) => {
      renderQueueButton()

      setMissing()
      await nextTick()

      expect(getQueueButtonIcon()).toHaveClass('icon-[lucide--triangle-alert]')

      clearMissing()
      await nextTick()

      expect(getQueueButtonIcon()).toHaveClass('icon-[lucide--play]')
    },
  )

  it.for(missingResourceCases)(
    'keeps the play icon when missing $label are on a graph not on screen',
    async ({ setMissing }) => {
      renderQueueButton()
      showGraphOnCanvas(new LGraph())

      setMissing()
      await nextTick()

      expect(getQueueButtonIcon()).toHaveClass('icon-[lucide--play]')
    },
  )

  it.for([
    {
      reason: 'stopped',
      tooltip: 'This deployment is stopped. Click to switch.',
    },
    {
      reason: 'starting',
      tooltip: 'This deployment is starting. Click to switch.',
    },
    { reason: 'failed', tooltip: 'This deployment failed. Click to switch.' },
    {
      reason: 'notReady',
      tooltip: "This deployment isn't ready. Click to switch.",
    },
  ] as const)(
    'says the deployment is $reason and still takes the click',
    async ({ reason, tooltip }) => {
      unreadyDeployment.reason = reason
      onTestFinished(() => {
        unreadyDeployment.reason = null
      })
      const { user } = renderQueueButton()
      const queueButton = screen.getByTestId('queue-button')

      expect(queueButton).toBeEnabled()
      await user.hover(queueButton)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(tooltip)

      await user.click(queueButton)
      expect(useCommandStore().execute).toHaveBeenCalledWith(
        'Comfy.QueuePrompt',
        expect.anything(),
      )
    },
  )

  it('turns Run on change off from the run options while the deployment is stopped', async () => {
    unreadyDeployment.reason = 'stopped'
    onTestFinished(() => {
      unreadyDeployment.reason = null
    })
    useQueueSettingsStore().mode = 'change'
    const { user } = renderQueueButton()

    await user.click(screen.getByTestId('queue-mode-menu-trigger'))
    await user.click(screen.getByRole('menuitemradio', { name: 'Run' }))

    expect(useQueueSettingsStore().mode).toBe('disabled')
  })

  it('keeps the payment message on a locked Run when the deployment is also stopped', async () => {
    unreadyDeployment.reason = 'stopped'
    onTestFinished(() => {
      unreadyDeployment.reason = null
    })
    const { user } = renderQueueButton({ paymentRecoveryLock: 'owner' })

    await user.hover(screen.getByTestId('queue-button'))

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Update payment to restore this subscription',
    )
  })

  it('keeps Run enabled with the missing-resource warning and tooltip', async () => {
    const { user } = renderQueueButton()
    useMissingModelStore().setMissingModels(ROOT, [missingModelCandidate])
    await nextTick()

    const queueButton = screen.getByTestId('queue-button')
    expect(queueButton).toBeEnabled()

    await user.hover(queueButton)

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Workflow contains missing resources',
    )
  })

  it('keeps the play icon for non-missing errors', async () => {
    renderQueueButton()
    useExecutionErrorStore().recordPromptError(ROOT, {
      type: 'execution',
      message: 'Failed to queue',
      details: '',
    })
    await nextTick()

    expect(getQueueButtonIcon()).toHaveClass('icon-[lucide--play]')
  })

  it('selects one queue mode without closing the radio menu', async () => {
    const { user } = renderQueueButton()

    await user.click(screen.getByTestId('queue-mode-menu-trigger'))
    await user.click(
      screen.getByRole('menuitemradio', { name: 'Run (On Change)' }),
    )

    expect(useQueueSettingsStore().mode).toBe('change')
    expect(screen.getByRole('menu')).toBeVisible()
    expect(
      useTelemetry()?.trackUiButtonClicked,
    ).toHaveBeenCalledExactlyOnceWith({
      button_id: 'queue_mode_option_run_on_change_selected',
      element_group: 'queue',
    })
  })

  it('keeps the run instant presentation while idle even with active jobs', async () => {
    renderQueueButton()
    const queueSettingsStore = useQueueSettingsStore()
    const queueStore = useQueueStore()

    queueSettingsStore.mode = 'instant-idle'
    queueStore.runningTasks = [createTask('run-1', 'in_progress')]
    await nextTick()

    const queueButton = screen.getByTestId('queue-button')

    expect(queueButton).toHaveTextContent('Run (Instant)')
    expect(queueButton).toHaveAttribute('data-variant', 'primary')
    expect(screen.getByTestId('queue-mode-menu-trigger')).toHaveAttribute(
      'data-variant',
      'primary',
    )
  })

  it('switches to stop presentation when instant mode is armed', async () => {
    renderQueueButton()
    const queueSettingsStore = useQueueSettingsStore()

    queueSettingsStore.mode = 'instant-running'
    await nextTick()

    const queueButton = screen.getByTestId('queue-button')

    expect(queueButton).toHaveTextContent('Stop Run (Instant)')
    expect(queueButton).toHaveAttribute('data-variant', 'destructive')
    expect(screen.getByTestId('queue-mode-menu-trigger')).toHaveAttribute(
      'data-variant',
      'destructive',
    )
  })

  it('disarms instant mode without interrupting even when jobs are active', async () => {
    const { user } = renderQueueButton()
    const queueSettingsStore = useQueueSettingsStore()
    const queueStore = useQueueStore()
    const commandStore = useCommandStore()

    queueSettingsStore.mode = 'instant-running'
    queueStore.runningTasks = [createTask('run-1', 'in_progress')]
    await nextTick()

    await user.click(screen.getByTestId('queue-button'))
    await nextTick()

    expect(queueSettingsStore.mode).toBe('instant-idle')
    const queueButton = screen.getByTestId('queue-button')
    expect(queueButton).toHaveTextContent('Run (Instant)')
    expect(queueButton).toHaveAttribute('data-variant', 'primary')

    expect(commandStore.execute).not.toHaveBeenCalled()
  })

  it('activates instant running mode when queueing again', async () => {
    const { user } = renderQueueButton()
    const queueSettingsStore = useQueueSettingsStore()
    const commandStore = useCommandStore()

    queueSettingsStore.mode = 'instant-idle'
    await nextTick()

    await user.click(screen.getByTestId('queue-button'))
    await nextTick()

    expect(queueSettingsStore.mode).toBe('instant-running')
    expect(commandStore.execute).toHaveBeenCalledWith('Comfy.QueuePrompt', {
      metadata: {
        subscribe_to_run: false,
        trigger_source: 'button',
      },
    })
  })
})
