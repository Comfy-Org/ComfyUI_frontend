import { shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import type { RenderedTreeExplorerNode } from '@/types/treeExplorerTypes'

export function useTreeFolderOperations<T>(
  expandNode: (node: RenderedTreeExplorerNode<T>) => void,
) {
  const { t } = useI18n()
  const newFolderNode = shallowRef<RenderedTreeExplorerNode<T> | null>(null)
  const addFolderTargetNode = shallowRef<RenderedTreeExplorerNode<T> | null>(
    null,
  )

  const generateTempKey = (parentKey: string) => {
    return `${parentKey}/new_folder_${Date.now()}`
  }

  const handleFolderCreation = async (newName: string) => {
    if (!newFolderNode.value || !addFolderTargetNode.value) return

    try {
      await addFolderTargetNode.value.handleAddFolder?.(newName)
    } finally {
      newFolderNode.value = null
      addFolderTargetNode.value = null
    }
  }

  const addFolderCommand = (targetNode: RenderedTreeExplorerNode<T>) => {
    expandNode(targetNode)
    newFolderNode.value = {
      key: generateTempKey(targetNode.key),
      label: '',
      leaf: false,
      children: [],
      icon: 'icon-[lucide--folder]',
      type: 'folder',
      totalLeaves: 0,
      badgeText: '',
      isEditingLabel: true,
    }
    addFolderTargetNode.value = targetNode
  }

  const getAddFolderMenuItem = (
    targetNode: RenderedTreeExplorerNode<T> | null,
  ): MenuItem => {
    return {
      label: t('g.newFolder'),
      icon: 'icon-[lucide--folder-plus]',
      command: () => {
        if (targetNode) addFolderCommand(targetNode)
      },
      visible: !!targetNode && !targetNode.leaf && !!targetNode.handleAddFolder,
    }
  }

  return {
    newFolderNode,
    addFolderCommand,
    getAddFolderMenuItem,
    handleFolderCreation,
  }
}
