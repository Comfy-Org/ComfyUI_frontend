import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent } from 'vue'
import type { PropType } from 'vue'
import { createI18n } from 'vue-i18n'

import type { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import MobileDisplay from '@/renderer/extensions/linearMode/MobileDisplay.vue'

vi.mock(import('@/platform/auth/composables/useCurrentUser'), () => ({
  useCurrentUser: () =>
    fromPartial<ReturnType<typeof useCurrentUser>>({
      isLoggedIn: computed(() => false),
    }),
}))

let capturedMenuItems: MenuItem[] = []

vi.mock(import('@/platform/workflow/core/services/workflowService'))

interface RadioOption {
  value: string
  label: string
}

const MenuRadioGroupStub = defineComponent({
  props: {
    options: {
      type: Array as PropType<RadioOption[]>,
      default: () => [],
    },
    modelValue: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  template: `<ul data-testid="workflow-options"><li v-for="option in options" :key="option.value"><button type="button" @click="$emit('update:modelValue', option.value)">{{ option.label }}</button></li></ul>`,
})

const MenuStub = defineComponent({
  props: {
    items: {
      type: Array as () => MenuItem[],
      default: () => [],
    },
  },
  setup(props, { slots }) {
    if (props.items.length > 0) capturedMenuItems = props.items
    return () => slots.default?.()
  },
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

function registerFileCommands() {
  const commandStore = useCommandStore()
  for (const id of [
    'Comfy.BrowseTemplates',
    'Comfy.RenameWorkflow',
    'Comfy.DuplicateWorkflow',
    'Comfy.SaveWorkflow',
    'Comfy.SaveWorkflowAs',
    'Comfy.ExportWorkflow',
    'Comfy.ExportWorkflowAPI',
    'Comfy.Undo',
    'Comfy.Redo',
    'Comfy.RefreshNodeDefinitions',
    'Comfy.Memory.UnloadModels',
    'Comfy.Memory.UnloadModelsAndExecutionCache',
    'Comfy.ShowSettingsDialog',
  ]) {
    commandStore.registerCommand({
      id,
      label: id,
      function: () => undefined,
    })
  }
}

function renderMobileDisplay() {
  capturedMenuItems = []
  return render(MobileDisplay, {
    global: {
      plugins: [i18n],
      stubs: {
        Menu: MenuStub,
        MenuRadioGroup: MenuRadioGroupStub,
        LinearControls: true,
        LinearPreview: true,
        MobileError: true,
        AssetsSidebarTab: true,
        CurrentUserButton: true,
      },
    },
  })
}

function visibleFileEntries() {
  const fileMenu = capturedMenuItems.find((item) => item.label === 'icon.file')
  const items = fileMenu?.items ?? []
  return items
    .filter((item) =>
      typeof item.visible === 'function'
        ? item.visible()
        : item.visible !== false,
    )
    .map((item) =>
      item.separator ? 'sep' : 'commandId' in item ? item.commandId : '',
    )
}

describe('MobileDisplay File submenu separators', () => {
  it('collapses leading and adjacent File separators for a viewer under projects, while keeping them identical to main when projects are off', async () => {
    onTestFinished(() => setSelectedProjectId(undefined))
    registerFileCommands()
    renderMobileDisplay()

    expect(screen.queryByRole('menubar')).toBeNull()
    expect(visibleFileEntries()).toEqual([
      'Comfy.RenameWorkflow',
      'Comfy.DuplicateWorkflow',
      'sep',
      'Comfy.SaveWorkflow',
      'Comfy.SaveWorkflowAs',
      'sep',
      'Comfy.ExportWorkflow',
      'Comfy.ExportWorkflowAPI',
    ])

    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.viewer,
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')

    expect(visibleFileEntries()).toEqual([
      'Comfy.ExportWorkflow',
      'Comfy.ExportWorkflowAPI',
    ])
  })
})

function makeWorkflow(path: string) {
  return new ComfyWorkflow({ path, modified: 0, size: 1 })
}

describe('MobileDisplay workflow switcher', () => {
  beforeEach(() => registerFileCommands())
  it('lists all saved App Mode apps sorted by name, plus the active workflow when it is not a saved app', () => {
    const zebra = makeWorkflow('workflows/Zebra.app.json')
    const alpha = makeWorkflow('workflows/Alpha.app.json')
    const plain = makeWorkflow('workflows/Plain.json')
    const unsaved = makeWorkflow('workflows/Unsaved Workflow.json')
    Object.assign(useWorkflowStore(), {
      persistedWorkflows: [zebra, plain, alpha],
      openWorkflows: [unsaved],
      activeWorkflow: unsaved,
    })

    renderMobileDisplay()

    const labels = within(screen.getByTestId('workflow-options'))
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(labels).toEqual(['Unsaved Workflow', 'Alpha', 'Zebra'])
  })

  it('does not duplicate the active workflow when it is a saved app', () => {
    const alpha = makeWorkflow('workflows/Alpha.app.json')
    const beta = makeWorkflow('workflows/Beta.app.json')
    Object.assign(useWorkflowStore(), {
      persistedWorkflows: [beta, alpha],
      openWorkflows: [alpha],
      activeWorkflow: alpha,
    })

    renderMobileDisplay()

    const labels = within(screen.getByTestId('workflow-options'))
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(labels).toEqual(['Alpha', 'Beta'])
  })

  it('opens a saved app that is not already open when it is selected', async () => {
    const alpha = makeWorkflow('workflows/Alpha.app.json')
    const beta = makeWorkflow('workflows/Beta.app.json')
    const store = useWorkflowStore()
    Object.assign(store, {
      persistedWorkflows: [alpha, beta],
      openWorkflows: [alpha],
      activeWorkflow: alpha,
    })
    vi.spyOn(store, 'getWorkflowByPath').mockImplementation(
      (path: string) =>
        [alpha, beta].find((workflow) => workflow.path === path) ?? null,
    )
    const openWorkflow = vi
      .mocked(useWorkflowService().openWorkflow)
      .mockResolvedValue(true)

    renderMobileDisplay()
    await userEvent.click(screen.getByRole('button', { name: 'Beta' }))

    expect(openWorkflow).toHaveBeenCalledWith(beta, { initiator: 'user' })
  })
})
