import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, ref } from 'vue'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type {
  PreparedWorkflowTemplate,
  useTemplateWorkflows
} from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import { useStartScreenActions } from './useStartScreenActions'

type TemplateWorkflows = ReturnType<typeof useTemplateWorkflows>
type TemplateWorkflowsMock = Pick<
  TemplateWorkflows,
  | 'loadWorkflowTemplate'
  | 'prepareWorkflowTemplate'
  | 'openPreparedWorkflowTemplate'
  | 'discardPreparedWorkflowTemplate'
  | 'loadingTemplateId'
>

const mocks = vi.hoisted(() => ({
  open: vi.fn(async () => true),
  showDialog: vi.fn(),
  loadWorkflowTemplate: vi.fn<TemplateWorkflows['loadWorkflowTemplate']>(),
  prepareWorkflowTemplate:
    vi.fn<TemplateWorkflows['prepareWorkflowTemplate']>(),
  offersChoice: false,
  needsSetup: false
}))

vi.mock(import('@/platform/workflow/core/services/workflowService'))
vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'),
  () => ({
    useOpenAgentPanel: () => ({
      enabled: ref(true),
      isOpening: ref(false),
      open: mocks.open
    })
  })
)
vi.mock(
  import('@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'),
  () => ({
    useWorkflowTemplateSelectorDialog: () => ({
      show: mocks.showDialog,
      hide: vi.fn()
    })
  })
)
vi.mock<{ useTemplateWorkflows: () => TemplateWorkflowsMock }>(
  import('@/platform/workflow/templates/composables/useTemplateWorkflows'),
  () => ({
    useTemplateWorkflows: () => ({
      loadWorkflowTemplate: mocks.loadWorkflowTemplate,
      prepareWorkflowTemplate: mocks.prepareWorkflowTemplate,
      openPreparedWorkflowTemplate: vi.fn<
        TemplateWorkflows['openPreparedWorkflowTemplate']
      >(async () => 'loaded'),
      discardPreparedWorkflowTemplate:
        vi.fn<TemplateWorkflows['discardPreparedWorkflowTemplate']>(),
      loadingTemplateId: computed(() => null)
    })
  })
)
vi.mock(
  import('@/platform/workflow/templates/composables/useTemplateModelAvailability'),
  () => ({
    useTemplateModelAvailability: () => ({
      resolveAvailability: vi.fn(async () => [])
    })
  })
)
vi.mock(
  import('@/platform/workflow/templates/utils/templateAssetSetup'),
  () => ({
    offersTemplateAssetChoice: () => mocks.offersChoice,
    needsTemplateAssetSetup: () => mocks.needsSetup,
    resolvePreparedInputAssets: vi.fn(async () => []),
    getPreparedSampleInputs: vi.fn(() => [])
  })
)

const flux: TemplateInfo = {
  name: 'flux',
  description: '',
  mediaType: 'image',
  mediaSubtype: 'webp'
}

function openTab(path: string): ComfyWorkflow {
  const workflowStore = useWorkflowStore()
  const tab = new ComfyWorkflow({ path, modified: 0, size: -1 })
  workflowStore.attachWorkflow(tab, workflowStore.openWorkflows.length)
  return tab
}

function setup() {
  const startTab = openTab('workflows/Unsaved Workflow.json')
  useWorkflowStore().activeWorkflow = startTab as LoadedComfyWorkflow
  useNewTabStartStore().offer(startTab)
  const actions = effectScope().run(() => useStartScreenActions())!
  return { actions, startTab }
}

beforeEach(() => {
  mocks.offersChoice = false
  mocks.needsSetup = false
})

describe('useStartScreenActions', () => {
  it('sends the prompt to the agent panel and leaves the start screen', async () => {
    const { actions, startTab } = setup()

    await expect(
      actions.askAgent({ text: '  a knitted octopus  ', attachments: [] })
    ).resolves.toBe(true)

    expect(mocks.open).toHaveBeenCalledWith(
      { text: 'a knitted octopus', attachments: [] },
      expect.any(Function),
      'send'
    )
    expect(useNewTabStartStore().isOffered(startTab)).toBe(false)
  })

  it('opens a template straight away where assets cannot be chosen, closing the empty start tab', async () => {
    const { actions, startTab } = setup()
    mocks.loadWorkflowTemplate.mockImplementationOnce(async () => {
      useWorkflowStore().activeWorkflow = openTab(
        'workflows/flux.json'
      ) as LoadedComfyWorkflow
      return 'loaded'
    })

    await actions.openTemplate(flux)

    expect(mocks.showDialog).not.toHaveBeenCalled()
    expect(useWorkflowService().closeWorkflow).toHaveBeenCalledWith(startTab, {
      warnIfUnsaved: false
    })
  })

  it("opens the templates dialog's detail view when the template needs setup", async () => {
    const { actions } = setup()
    mocks.offersChoice = true
    mocks.needsSetup = true
    const prepared: PreparedWorkflowTemplate = {
      id: 'flux',
      sourceModule: 'default',
      workflowName: 'Flux',
      controller: new AbortController(),
      data: {
        json: { version: 0.4, nodes: [] },
        strict: false,
        template: undefined
      }
    }
    mocks.prepareWorkflowTemplate.mockResolvedValueOnce(prepared)

    await actions.openTemplate(flux)

    expect(mocks.showDialog).toHaveBeenCalledWith(
      'new_tab',
      expect.objectContaining({ initialTemplate: 'flux' })
    )
    expect(mocks.loadWorkflowTemplate).not.toHaveBeenCalled()
  })
})
