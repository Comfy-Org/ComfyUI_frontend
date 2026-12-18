import { fromPartial } from '@total-typescript/shoehorn'

import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { computed, defineComponent } from 'vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { useAppMode } from '@/composables/useAppMode'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { extractWorkflowFromAsset } from '@/platform/workflow/utils/workflowExtractionUtil'
import { app } from '@/scripts/app'
import { ChangeTracker } from '@/scripts/changeTracker'

import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import LinearPreview from './LinearPreview.vue'
import type { OutputSelection } from './linearModeTypes'

const outputHistoryState = vi.hoisted(() => ({
  isWorkflowActive: false
}))

const spies = vi.hoisted(() => ({
  cancelActiveWorkflowJobs: vi.fn()
}))

vi.mock(import('@/composables/useAppMode'))

vi.mock<unknown>(
  import('@/renderer/extensions/linearMode/useOutputHistory'),
  async () => {
    const { computed } = await import('vue')
    return {
      useOutputHistory: () => ({
        allOutputs: () => [],
        isWorkflowActive: computed(() => outputHistoryState.isWorkflowActive),
        cancelActiveWorkflowJobs: spies.cancelActiveWorkflowJobs
      })
    }
  }
)

vi.mock(import('@/platform/assets/composables/useMediaAssetActions'))

vi.mock(import('@/platform/workflow/utils/workflowExtractionUtil'), () => ({
  extractWorkflowFromAsset: vi.fn()
}))

vi.mock(import('@/scripts/app'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        delete: 'Delete',
        download: 'Download',
        moreOptions: 'More Options'
      },
      linearMode: {
        rerun: 'Rerun',
        reuseParameters: 'Reuse Parameters',
        cancelThisRun: 'Cancel this run',
        downloadAll: 'Download all'
      }
    }
  }
})

function renderPreview(
  props: { mobile?: boolean } = {},
  emitSelection?: OutputSelection
) {
  // happy-dom focuses Reka's non-focusable wrapper: https://github.com/unovue/reka-ui/issues/2803
  const preventAutofocus = (event: Event) => event.preventDefault()
  document.addEventListener(
    'focusScope.autoFocusOnMount',
    preventAutofocus,
    true
  )
  onTestFinished(() =>
    document.removeEventListener(
      'focusScope.autoFocusOnMount',
      preventAutofocus,
      true
    )
  )
  const user = userEvent.setup()
  const outputHistoryStub = emitSelection
    ? defineComponent({
        emits: ['update-selection'],
        mounted() {
          this.$emit('update-selection', emitSelection)
        },
        template: '<div data-testid="output-history" />'
      })
    : {
        template: '<div data-testid="output-history" />'
      }
  const result = render(LinearPreview, {
    props,
    global: {
      plugins: [i18n],
      stubs: {
        ImagePreview: { template: '<div data-testid="image-preview" />' },
        LatentPreview: { template: '<div data-testid="latent-preview" />' },
        LinearWelcome: { template: '<div data-testid="linear-welcome" />' },
        LinearArrange: { template: '<div data-testid="linear-arrange" />' },
        MediaOutputPreview: true,
        OutputHistory: outputHistoryStub
      }
    }
  })
  return { ...result, user }
}

describe('LinearPreview', () => {
  beforeEach(() => {
    useAppMode().isBuilderMode = computed(() => false)
    useAppMode().isArrangeMode = computed(() => false)
    outputHistoryState.isWorkflowActive = false
  })

  it('renders the welcome screen and output history when idle', () => {
    renderPreview()

    expect(screen.getByTestId('linear-welcome')).toBeInTheDocument()
    expect(screen.getByTestId('output-history')).toBeInTheDocument()
  })

  it('hides the output history in builder mode', () => {
    useAppMode().isBuilderMode = computed(() => true)

    renderPreview()

    expect(screen.queryByTestId('output-history')).not.toBeInTheDocument()
  })

  it('shows the arrange view in arrange mode', () => {
    useAppMode().isArrangeMode = computed(() => true)

    renderPreview()

    expect(screen.getByTestId('linear-arrange')).toBeInTheDocument()
    expect(screen.queryByTestId('linear-welcome')).not.toBeInTheDocument()
  })

  it('shows the latent preview and cancel control while a workflow is active', async () => {
    outputHistoryState.isWorkflowActive = true

    const { user } = renderPreview()

    expect(screen.getByTestId('latent-preview')).toBeInTheDocument()

    await user.click(screen.getByTestId('linear-cancel-run'))

    expect(spies.cancelActiveWorkflowJobs).toHaveBeenCalled()
  })

  it('hides cancel, rerun, and delete actions for a viewer in a non-default project', async () => {
    try {
      vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
        listProjectsByRole.viewer
      )
      const store = useProjectsStore()
      await store.load()
      store.select('proj-studio')

      outputHistoryState.isWorkflowActive = true
      const { unmount } = renderPreview()
      expect(screen.queryByTestId('linear-cancel-run')).toBeNull()
      unmount()

      const asset = fromPartial<AssetItem>({
        id: 'a1',
        name: 'out.png',
        tags: []
      })
      renderPreview({}, { asset, canShowPreview: true })
      expect(await screen.findByText('Reuse Parameters')).toBeInTheDocument()
      expect(screen.queryByText('Rerun')).toBeNull()
      expect(screen.queryByRole('button', { name: 'More Options' })).toBeNull()
    } finally {
      setSelectedProjectId(undefined)
    }
  })

  it.for([
    [
      'projects on, default project with can_delete absent',
      listProjectsByRole.editor,
      'proj-default',
      undefined,
      false
    ],
    [
      'projects on with can_delete true',
      listProjectsByRole.editor,
      'proj-studio',
      true,
      true
    ],
    [
      'projects on with can_delete false',
      listProjectsByRole.editor,
      'proj-studio',
      false,
      false
    ],
    [
      'projects on with project admin and can_delete false',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      false,
      false
    ],
    ['projects off with can_delete absent', null, null, undefined, true],
    ['projects off with can_delete false', null, null, false, true]
  ] as const)(
    'gates selected asset Delete menu by job can_delete for %s',
    async ([, response, projectId, canDelete, expected]) => {
      try {
        if (response) {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select(projectId)
        }

        const asset = fromPartial<AssetItem>({
          id: 'job-1',
          name: 'out.png',
          tags: ['output'],
          user_metadata: {
            jobId: 'job-1',
            subfolder: '',
            ...(typeof canDelete === 'boolean' && { can_delete: canDelete })
          }
        })
        renderPreview({}, { asset, canShowPreview: true })
        await screen.findByText('Reuse Parameters')
        const more = screen.queryByRole('button', { name: 'More Options' })
        expect(more !== null).toBe(expected)
      } finally {
        setSelectedProjectId(undefined)
      }
    }
  )

  it('shows the selected asset actions and latent image when a selection is made', async () => {
    const asset = fromPartial<AssetItem>({
      id: 'a1',
      name: 'out.png',
      tags: []
    })
    const selection: OutputSelection = {
      asset,
      canShowPreview: true,
      latentPreviewUrl: 'blob:preview'
    }

    renderPreview({}, selection)

    expect(await screen.findByTestId('linear-output-info')).toBeInTheDocument()
    expect(screen.getByTestId('image-preview')).toBeInTheDocument()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'More Options' }))
    expect(
      await screen.findByRole('menuitem', { name: 'Delete' })
    ).toBeInTheDocument()
    expect(screen.getByText('Rerun')).toBeInTheDocument()
    expect(screen.getByText('Reuse Parameters')).toBeInTheDocument()
  })

  it('restores the parameters of a run as a load, not from undo history', async () => {
    const withSeed = (seed: number): ComfyWorkflowJSON => ({
      id: app.rootGraph.id,
      revision: 0,
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'KSampler',
          pos: [0, 0],
          size: [200, 100],
          flags: {},
          order: 0,
          mode: 0,
          properties: {},
          widgets_values: [seed]
        }
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4
    })
    vi.mocked(extractWorkflowFromAsset).mockResolvedValue({
      workflow: withSeed(7),
      filename: 'run.json'
    })
    vi.mocked(app.loadGraphData).mockResolvedValue(true)
    const tracker = new ChangeTracker(
      fromPartial({ path: '/linear.json' }),
      withSeed(3)
    )
    useWorkflowStore().activeWorkflow = fromPartial({ changeTracker: tracker })
    const asset = fromPartial<AssetItem>({
      id: 'a1',
      name: 'out.png',
      tags: []
    })
    const { user } = renderPreview({}, { asset, canShowPreview: true })

    await user.click(
      await screen.findByRole('button', { name: 'Reuse Parameters' })
    )

    await vi.waitFor(() => expect(app.loadGraphData).toHaveBeenCalledOnce())
    const [loaded, , , , options] = vi.mocked(app.loadGraphData).mock.calls[0]
    expect(loaded?.nodes.map((node) => node.widgets_values)).toEqual([[7]])
    expect(
      tracker.undoQueue.map(({ nodes }) => nodes[0]?.widgets_values)
    ).toEqual([[3]])
    expect(options?.restoreHistory).not.toBe(true)
  })

  it.for([
    {
      name: 'loads a different workflow as a user activation on Reuse Parameters',
      workflowId: 'other-workflow-id'
    },
    {
      name: 'loads the matching workflow as a user activation when no change tracker exists',
      workflowId: 'current-workflow-id'
    }
  ])('$name', async ({ workflowId }) => {
    app.rootGraph.id = 'current-workflow-id'
    const workflow = fromPartial<ComfyWorkflowJSON>({ id: workflowId })
    vi.mocked(extractWorkflowFromAsset).mockResolvedValue({
      workflow,
      filename: 'out.json'
    })
    const asset = fromPartial<AssetItem>({
      id: 'a1',
      name: 'out.png',
      tags: []
    })
    const selection: OutputSelection = {
      asset,
      canShowPreview: true
    }

    const { user } = renderPreview({}, selection)
    await user.click(
      await screen.findByRole('button', { name: 'Reuse Parameters' })
    )

    expect(app.loadGraphData).toHaveBeenCalledWith(workflow, true, true, null, {
      initiator: 'user'
    })
  })
})
