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
import type { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'

import { useStartScreenActions } from './useStartScreenActions'

type TemplateWorkflows = ReturnType<typeof useTemplateWorkflows>
type TemplateDialog = ReturnType<typeof useWorkflowTemplateSelectorDialog>

const mocks = vi.hoisted(() => ({
  open: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  showDialog: vi.fn<TemplateDialog['show']>(),
  loadWorkflowTemplate: vi.fn<TemplateWorkflows['loadWorkflowTemplate']>(),
  prepareWorkflowTemplate:
    vi.fn<TemplateWorkflows['prepareWorkflowTemplate']>(),
  offersChoice: false,
  needsSetup: false
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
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
vi.mock<{
  useTemplateWorkflows: () => Pick<
    TemplateWorkflows,
    | 'loadWorkflowTemplate'
    | 'prepareWorkflowTemplate'
    | 'openPreparedWorkflowTemplate'
    | 'discardPreparedWorkflowTemplate'
    | 'loadingTemplateId'
  >
}>(
  import('@/platform/workflow/templates/composables/useTemplateWorkflows'),
  () => ({
    useTemplateWorkflows: () => ({
      loadWorkflowTemplate: mocks.loadWorkflowTemplate,
      prepareWorkflowTemplate: mocks.prepareWorkflowTemplate,
      openPreparedWorkflowTemplate: vi.fn(async () => 'loaded' as const),
      discardPreparedWorkflowTemplate: vi.fn(),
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
  return {
    actions: effectScope().run(() => useStartScreenActions())!,
    startTab
  }
}

beforeEach(() => {
  mocks.offersChoice = false
  mocks.needsSetup = false
})

describe('useStartScreenActions', () => {
  const attachment = {} as ComposerAttachment

  it.for<{
    name: string
    draft: AgentPromptDraft
    sent: AgentPromptDraft | null
  }>([
    {
      name: 'trims and sends a text prompt',
      draft: { text: '  a knitted octopus  ', attachments: [] },
      sent: { text: 'a knitted octopus', attachments: [] }
    },
    {
      name: 'sends an attachment-only draft',
      draft: { text: '', attachments: [attachment] },
      sent: { text: '', attachments: [attachment] }
    },
    {
      name: 'ignores an empty draft',
      draft: { text: '  ', attachments: [] },
      sent: null
    }
  ])('$name', async ({ draft, sent }) => {
    const { actions, startTab } = setup()

    await expect(actions.askAgent(draft)).resolves.toBe(sent !== null)

    if (sent) {
      expect(mocks.open).toHaveBeenCalledWith(
        sent,
        expect.any(Function),
        'send'
      )
      expect(useNewTabStartStore().isOffered(startTab)).toBe(false)
    } else {
      expect(mocks.open).not.toHaveBeenCalled()
      expect(useNewTabStartStore().isOffered(startTab)).toBe(true)
    }
  })

  it('only wants the send while the start tab is still active', async () => {
    const { actions } = setup()
    await actions.askAgent({ text: 'a cat' })
    const isStillWanted = mocks.open.mock.lastCall?.[1] as () => boolean

    expect(isStillWanted()).toBe(true)
    useWorkflowStore().activeWorkflow = null
    expect(isStillWanted()).toBe(false)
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

  it('closes the empty start tab after a template opened from the Templates chip', async () => {
    const { actions, startTab } = setup()

    actions.browseTemplates()
    useWorkflowStore().activeWorkflow = openTab(
      'workflows/flux.json'
    ) as LoadedComfyWorkflow
    mocks.showDialog.mock.lastCall?.[1]?.afterClose?.()
    await vi.waitFor(() =>
      expect(useWorkflowService().closeWorkflow).toHaveBeenCalledWith(
        startTab,
        { warnIfUnsaved: false }
      )
    )
  })

  it('opens the agent panel on its skills screen for Manage skills', async () => {
    const { actions } = setup()

    await actions.openAgentSkills()

    expect(mocks.open).toHaveBeenCalled()
    expect(useAgentPanelStore().view).toEqual({ screen: 'skills' })
  })
})
