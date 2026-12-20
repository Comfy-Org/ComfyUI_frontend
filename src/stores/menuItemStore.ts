import { defineStore } from 'pinia'
import { ref } from 'vue'

import type {
  MenuItem,
  MenuItemAction,
} from '@comfyorg/design-system/lib/menu/types'
import { CORE_MENU_COMMANDS } from '@/constants/coreMenuCommands'
import type { ComfyExtension } from '@/types/comfy'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

const SELECTED_PROJECT_WORKFLOW_WRITE_COMMANDS = new Set([
  'Comfy.NewBlankWorkflow',
  'Comfy.SaveWorkflowAs',
])

const EXISTING_WORKFLOW_WRITE_COMMANDS = new Set([
  'Comfy.SaveWorkflow',
  'Comfy.RenameWorkflow',
])

export interface CommandMenuItem extends MenuItemAction {
  commandId: string
}

export type AppMenuItem = MenuItem | CommandMenuItem

function isMenuItemVisible(item: AppMenuItem): boolean {
  if (item.visible === undefined) return true
  return typeof item.visible === 'function' ? item.visible() : item.visible
}

export function isSeparatorVisible(
  level: AppMenuItem[],
  separator: AppMenuItem,
): boolean {
  const index = level.indexOf(separator)
  if (index <= 0 || index >= level.length - 1) return false

  let hasVisibleBefore = false
  for (let i = index - 1; i >= 0; i--) {
    const entry = level[i]
    if (entry.separator) break
    if (isMenuItemVisible(entry)) {
      hasVisibleBefore = true
      break
    }
  }
  if (!hasVisibleBefore) return false

  for (let i = index + 1; i < level.length; i++) {
    const entry = level[i]
    if (!entry.separator && isMenuItemVisible(entry)) return true
  }
  return false
}

export const useMenuItemStore = defineStore('menuItem', () => {
  const commandStore = useCommandStore()
  const workflowStore = useWorkflowStore()
  const { can, canWriteWorkflow, canDuplicateWorkflow } =
    useProjectPermissions()
  const menuItems = ref<AppMenuItem[]>([])

  const registerMenuGroup = (path: string[], items: AppMenuItem[]) => {
    let currentLevel = menuItems.value

    // Traverse the path, creating nodes if necessary
    for (let i = 0; i < path.length; i++) {
      const segment = path[i]
      const foundIndex = currentLevel.findIndex(
        (item) => item.label === segment,
      )
      let found = currentLevel[foundIndex]

      if (foundIndex === -1) {
        // Create a new node if it doesn't exist
        found = {
          label: segment,
          key: segment,
          items: [],
        }
        currentLevel.push(found)
      }

      if (!found.items) {
        const { checked, command, radioGroup, separator, ...metadata } = found
        found = { ...metadata, items: [] }
        currentLevel[foundIndex] = found
      }

      // Move to the next level
      currentLevel = found.items
    }

    if (currentLevel.length > 0) {
      const separator: AppMenuItem = {
        separator: true,
        visible: () =>
          !useProjectsStore().available ||
          isSeparatorVisible(currentLevel, separator),
      }
      currentLevel.push(separator)
    }
    // Add the new items to the last level
    currentLevel.push(...items)
  }
  function commandIdToMenuItem(commandId: string): CommandMenuItem {
    const command = commandStore.getCommand(commandId)
    return {
      command: () => commandStore.execute(command.id),
      label: command.menubarLabel,
      icon: command.id === 'Comfy.NewBlankWorkflow' ? undefined : command.icon,
      tooltip: command.tooltip,
      commandId: command.id,
      checked: command.active,
      visible:
        command.id === 'Comfy.DuplicateWorkflow'
          ? () => canDuplicateWorkflow(workflowStore.activeWorkflow)
          : SELECTED_PROJECT_WORKFLOW_WRITE_COMMANDS.has(command.id)
            ? () => can('project.workflow', 'write_own')
            : EXISTING_WORKFLOW_WRITE_COMMANDS.has(command.id)
              ? () => canWriteWorkflow(workflowStore.activeWorkflow)
              : undefined,
      shortcut: () => command.keybinding?.combo.toString(),
      pressAndHoldInterval:
        command.id === 'Comfy.Canvas.ZoomIn' ||
        command.id === 'Comfy.Canvas.ZoomOut'
          ? 50
          : undefined,
      trailingIcon:
        command.id === 'Comfy.NewBlankWorkflow' ? command.icon : undefined,
    }
  }

  const registerCommands = (path: string[], commandIds: string[]) => {
    const items = commandIds.map(commandIdToMenuItem)
    registerMenuGroup(path, items)
  }

  const loadExtensionMenuCommands = (extension: ComfyExtension) => {
    if (!extension.menuCommands) {
      return
    }

    const extensionCommandIds = new Set(
      extension.commands?.map((command) => command.id) ?? [],
    )
    extension.menuCommands.forEach((menuCommand) => {
      const commands = menuCommand.commands.filter((command) =>
        extensionCommandIds.has(command),
      )
      if (commands.length) {
        registerCommands(menuCommand.path, commands)
      }
    })
  }

  const registerCoreMenuCommands = () => {
    for (const [path, commands] of CORE_MENU_COMMANDS) {
      registerCommands(path, commands)
    }
  }

  return {
    menuItems,
    registerMenuGroup,
    registerCommands,
    loadExtensionMenuCommands,
    registerCoreMenuCommands,
    commandIdToMenuItem,
  }
})
