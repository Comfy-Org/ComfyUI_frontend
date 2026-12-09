import { describe, expect, it, vi } from 'vitest'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useMenuItemStore } from '@/stores/menuItemStore'

describe('menuItemStore', () => {
  it('places the New Blank Workflow icon only at the trailing edge', () => {
    useCommandStore().registerCommand({
      id: 'Comfy.NewBlankWorkflow',
      label: 'New',
      icon: 'icon-plus',
      function: () => undefined
    })

    const item = useMenuItemStore().commandIdToMenuItem(
      'Comfy.NewBlankWorkflow'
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
        options: [{ value: 'first', label: 'First', command: () => undefined }]
      }
    })

    store.registerMenuGroup(
      ['Group'],
      [{ key: 'child', label: 'Child', command: () => undefined }]
    )

    expect(store.menuItems[0]).toMatchObject({
      label: 'Group',
      items: [{ key: 'child', label: 'Child' }]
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
      true
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true
    ],
    ['projects off', null, null, true]
  ] as const)(
    'gates workflow write menu commands by project.workflow permission for %s',
    async ([, response, projectId, expected]) => {
      try {
        const commandStore = useCommandStore()
        for (const id of [
          'Comfy.NewBlankWorkflow',
          'Comfy.SaveWorkflow',
          'Comfy.SaveWorkflowAs',
          'Comfy.ExportWorkflow'
        ]) {
          commandStore.registerCommand({
            id,
            label: id,
            function: () => undefined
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
          'Comfy.SaveWorkflowAs'
        ]) {
          const item = menuItemStore.commandIdToMenuItem(id)
          const visible =
            typeof item.visible === 'function' ? item.visible() : item.visible
          expect(visible).toBe(expected)
        }
        expect(
          menuItemStore.commandIdToMenuItem('Comfy.ExportWorkflow').visible
        ).toBeUndefined()
      } finally {
        setSelectedProjectId(undefined)
      }
    }
  )
})
