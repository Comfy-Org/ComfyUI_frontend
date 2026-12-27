import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import type { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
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

const MenuStub = defineComponent({
  props: {
    items: {
      type: Array as () => MenuItem[],
      default: () => [],
    },
  },
  setup(props) {
    if (props.items.length > 0) capturedMenuItems = props.items
    return () => null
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
        MenuRadioGroup: true,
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
