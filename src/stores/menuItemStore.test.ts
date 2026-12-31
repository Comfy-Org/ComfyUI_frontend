import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useMenuItemStore } from '@/stores/menuItemStore'

describe('menuItemStore', () => {
  it('places the New Blank Workflow icon only at the trailing edge', () => {
    useCommandStore().registerCommand({
      id: 'Comfy.NewBlankWorkflow',
      label: 'New',
      icon: 'icon-plus',
      function: () => undefined,
    })

    const item = useMenuItemStore().commandIdToMenuItem(
      'Comfy.NewBlankWorkflow',
    )

    expect(item.icon).toBeUndefined()
    expect(item.trailingIcon).toBe('icon-plus')
  })

  it('drops action-only fields when converting an item to a submenu', () => {
    const store = useMenuItemStore()
    store.menuItems.push({
      label: 'Group',
      radioGroup: {
        value: 'first',
        options: [{ value: 'first', label: 'First', command: () => undefined }],
      },
    })

    store.registerMenuGroup(
      ['Group'],
      [{ key: 'child', label: 'Child', command: () => undefined }],
    )

    expect(store.menuItems[0]).toMatchObject({
      label: 'Group',
      items: [{ key: 'child', label: 'Child' }],
    })
    expect(store.menuItems[0]).not.toHaveProperty('radioGroup')
  })

  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true,
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true,
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true,
    ],
    ['projects off', null, null, true],
  ] as const)(
    'gates workflow write menu commands by project.workflow permission for %s',
    async ([, response, projectId, expected]) => {
      try {
        const commandStore = useCommandStore()
        for (const id of [
          'Comfy.NewBlankWorkflow',
          'Comfy.SaveWorkflow',
          'Comfy.SaveWorkflowAs',
          'Comfy.ExportWorkflow',
        ]) {
          commandStore.registerCommand({
            id,
            label: id,
            function: () => undefined,
          })
        }
        if (response) {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select(projectId)
        }

        const menuItemStore = useMenuItemStore()
        for (const id of [
          'Comfy.NewBlankWorkflow',
          'Comfy.SaveWorkflow',
          'Comfy.SaveWorkflowAs',
        ]) {
          const item = menuItemStore.commandIdToMenuItem(id)
          const visible =
            typeof item.visible === 'function' ? item.visible() : item.visible
          expect(visible).toBe(expected)
        }
        expect(
          menuItemStore.commandIdToMenuItem('Comfy.ExportWorkflow').visible,
        ).toBeUndefined()
      } finally {
        setSelectedProjectId(undefined)
      }
    },
  )

  it.for([
    [
      'unmodified saved workflow from writable project with read-only selected',
      'proj-writable',
      'proj-readonly',
      false,
      { save: true, rename: true, saveAs: false, duplicate: true },
    ],
    [
      'modified workflow from writable project with read-only selected',
      'proj-writable',
      'proj-readonly',
      true,
      { save: true, rename: true, saveAs: false, duplicate: false },
    ],
    [
      'unmodified saved workflow from read-only project with writable selected',
      'proj-readonly',
      'proj-writable',
      false,
      { save: false, rename: false, saveAs: true, duplicate: false },
    ],
  ] as const)(
    'gates menu commands for %s',
    async ([, sourceProjectId, selectedProjectId, isModified, expected]) => {
      try {
        const commandStore = useCommandStore()
        for (const id of [
          'Comfy.SaveWorkflow',
          'Comfy.RenameWorkflow',
          'Comfy.SaveWorkflowAs',
          'Comfy.DuplicateWorkflow',
        ]) {
          commandStore.registerCommand({
            id,
            label: id,
            function: () => undefined,
          })
        }

        const writableProject = {
          ...listProjectsByRole.editor.projects[1],
          id: 'proj-writable',
          name: 'Writable',
        }
        const readOnlyProject = {
          ...listProjectsByRole.viewer.projects[1],
          id: 'proj-readonly',
          name: 'ReadOnly',
        }
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce({
          ...listProjectsByRole.editor,
          projects: [
            listProjectsByRole.editor.projects[0],
            writableProject,
            readOnlyProject,
          ],
        })
        const projectsStore = useProjectsStore()
        await projectsStore.load()
        projectsStore.select(selectedProjectId)

        const workflowStore = useWorkflowStore()
        workflowStore.activeWorkflow = fromPartial<
          NonNullable<typeof workflowStore.activeWorkflow>
        >({
          instanceId: 'wf-retained',
          isPersisted: true,
          isTemporary: false,
          isModified,
        })
        setProjectWorkflowMeta('wf-retained', {
          id: 'remote-wf-1',
          projectId: sourceProjectId,
          latestVersion: 1,
        })

        const menuItemStore = useMenuItemStore()
        const isVisible = (id: string) => {
          const item = menuItemStore.commandIdToMenuItem(id)
          return typeof item.visible === 'function'
            ? item.visible()
            : item.visible
        }

        expect(isVisible('Comfy.SaveWorkflow')).toBe(expected.save)
        expect(isVisible('Comfy.RenameWorkflow')).toBe(expected.rename)
        expect(isVisible('Comfy.SaveWorkflowAs')).toBe(expected.saveAs)
        expect(isVisible('Comfy.DuplicateWorkflow')).toBe(expected.duplicate)
      } finally {
        clearProjectWorkflowMeta()
        setSelectedProjectId(undefined)
      }
    },
  )

  it('hides leading, trailing, and adjacent separators when gated groups are hidden, while keeping all separators visible when all entries are visible', async () => {
    try {
      const commandStore = useCommandStore()
      for (const id of [
        'Comfy.NewBlankWorkflow',
        'Comfy.OpenWorkflow',
        'Comfy.SaveWorkflowAs',
        'Comfy.ExportWorkflow',
      ]) {
        commandStore.registerCommand({
          id,
          label: id,
          function: () => undefined,
        })
      }

      const menuItemStore = useMenuItemStore()
      menuItemStore.registerCommands([], ['Comfy.NewBlankWorkflow'])
      menuItemStore.registerCommands([], ['Comfy.OpenWorkflow'])
      menuItemStore.registerCommands([], ['Comfy.SaveWorkflowAs'])
      menuItemStore.registerCommands([], ['Comfy.ExportWorkflow'])
      menuItemStore.registerCommands([], ['Comfy.SaveWorkflowAs'])

      const visibleEntries = () =>
        menuItemStore.menuItems.filter((item) =>
          typeof item.visible === 'function'
            ? item.visible()
            : item.visible !== false,
        )

      expect(
        visibleEntries().map((item) =>
          item.separator ? 'sep' : 'commandId' in item ? item.commandId : '',
        ),
      ).toEqual([
        'Comfy.NewBlankWorkflow',
        'sep',
        'Comfy.OpenWorkflow',
        'sep',
        'Comfy.SaveWorkflowAs',
        'sep',
        'Comfy.ExportWorkflow',
        'sep',
        'Comfy.SaveWorkflowAs',
      ])

      vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
        listProjectsByRole.viewer,
      )
      const projectsStore = useProjectsStore()
      await projectsStore.load()
      projectsStore.select('proj-studio')

      expect(
        visibleEntries().map((item) =>
          item.separator ? 'sep' : 'commandId' in item ? item.commandId : '',
        ),
      ).toEqual(['Comfy.OpenWorkflow', 'sep', 'Comfy.ExportWorkflow'])
    } finally {
      setSelectedProjectId(undefined)
    }
  })

  it('keeps separators visible when projects are unavailable even next to hidden items or empty groups', () => {
    const menuItemStore = useMenuItemStore()
    menuItemStore.registerMenuGroup(
      [],
      [{ key: 'hidden', label: 'Hidden', visible: false, command: () => {} }],
    )
    menuItemStore.registerMenuGroup(
      [],
      [{ key: 'shown', label: 'Shown', command: () => {} }],
    )
    menuItemStore.registerMenuGroup([], [])

    const separators = menuItemStore.menuItems.filter((item) => item.separator)
    expect(separators).toHaveLength(2)
    for (const separator of separators) {
      const visible =
        typeof separator.visible === 'function'
          ? separator.visible()
          : separator.visible
      expect(visible).toBe(true)
    }
  })
})
