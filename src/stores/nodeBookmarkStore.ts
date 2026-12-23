import type { BookmarkCustomization } from '@comfyorg/settings-core/types'
import { clone } from 'es-toolkit/compat'
import { defineStore } from 'pinia'
import { computed } from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { t } from '@/i18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { TreeNode } from '@/types/treeExplorerTypes'

import {
  buildNodeDefTree,
  createDummyFolderNodeDef,
  useNodeDefStore,
} from './nodeDefStore'

const BOOKMARK_SETTING_ID = 'Comfy.NodeLibrary.Bookmarks.V2'

export const useNodeBookmarkStore = defineStore('nodeBookmark', () => {
  const settingStore = useSettingStore()
  const nodeDefStore = useNodeDefStore()
  const { toastErrorHandler } = useErrorHandling()
  const bookmarks = computed<string[]>(() =>
    settingStore.get(BOOKMARK_SETTING_ID),
  )

  const bookmarksSet = computed<Set<string>>(() => new Set(bookmarks.value))

  const bookmarkedRoot = computed<TreeNode<ComfyNodeDefImpl>>(() =>
    buildBookmarkTree(bookmarks.value),
  )

  // For a node in custom bookmark folders, check if its nodePath is in bookmarksSet
  // For a node in the nodeDefStore, check if its name is bookmarked at top level
  const isBookmarked = (node: ComfyNodeDefImpl) =>
    bookmarksSet.value.has(node.nodePath) || bookmarksSet.value.has(node.name)

  let pendingBookmarkEdit: Promise<unknown> = Promise.resolve()
  let queuedBookmarkEdits = 0

  const afterPendingBookmarkEdit = <T>(edit: () => Promise<T>): Promise<T> => {
    queuedBookmarkEdits++
    const next = pendingBookmarkEdit.then(edit).finally(() => {
      queuedBookmarkEdits--
    })
    pendingBookmarkEdit = next.catch(() => undefined)
    return next
  }

  const unlessBookmarksSaving = <T>(edit: () => Promise<T>): Promise<T> =>
    queuedBookmarkEdits > 0
      ? Promise.reject(
          new Error(t('sideToolbar.nodeLibraryTab.bookmarksStillSaving')),
        )
      : afterPendingBookmarkEdit(edit)

  const toggleBookmark = (node: ComfyNodeDefImpl) =>
    afterPendingBookmarkEdit(async () => {
      if (!isBookmarked(node)) return writeBookmarkAdded(node.name)
      await writeBookmarkRemoved(node.nodePath)
      await writeBookmarkRemoved(node.name)
    })

  const buildBookmarkTree = (bookmarks: string[]) => {
    const bookmarkNodes = bookmarks
      .map((bookmark: string) => {
        if (bookmark.endsWith('/')) return createDummyFolderNodeDef(bookmark)

        const parts = bookmark.split('/')
        const name = parts.pop() ?? ''
        const category = parts.join('/')
        const srcNodeDef = nodeDefStore.getNodeDefByName(name)
        if (!srcNodeDef) return null
        const nodeDef = clone(srcNodeDef)
        nodeDef.category = category
        return nodeDef
      })
      .filter((nodeDef) => nodeDef !== null)
    return buildNodeDefTree(bookmarkNodes)
  }

  const writeBookmarkAdded = async (nodePath: string) => {
    await settingStore.set(BOOKMARK_SETTING_ID, [...bookmarks.value, nodePath])
  }

  const writeBookmarkRemoved = async (nodePath: string) => {
    await settingStore.set(
      BOOKMARK_SETTING_ID,
      bookmarks.value.filter((b: string) => b !== nodePath),
    )
  }

  const addBookmark = (nodePath: string) =>
    afterPendingBookmarkEdit(() => writeBookmarkAdded(nodePath))

  const addNewBookmarkFolder = (
    parent: ComfyNodeDefImpl | undefined,
    folderName: string,
  ) =>
    unlessBookmarksSaving(async () => {
      const parentPath = parent?.nodePath ?? ''
      const newFolderPath = parentPath + folderName + '/'
      await writeBookmarkAdded(newFolderPath)
      return newFolderPath
    })

  const renameBookmarkFolder = (
    folderNode: ComfyNodeDefImpl,
    newName: string,
  ) => unlessBookmarksSaving(() => renameFolder(folderNode, newName))

  const renameFolder = async (
    folderNode: ComfyNodeDefImpl,
    newName: string,
  ) => {
    if (!folderNode.isDummyFolder) {
      toastErrorHandler(
        new Error(t('sideToolbar.nodeLibraryTab.cannotRenameNonFolder')),
      )
      return false
    }

    if (newName.includes('/')) {
      toastErrorHandler(
        new Error(t('sideToolbar.nodeLibraryTab.folderNameContainsSlash')),
      )
      return false
    }

    const folderPath = folderNode.nodePath
    const newNodePath =
      folderPath.split('/').slice(0, -2).concat(newName).join('/') + '/'

    if (newNodePath === folderPath) {
      return true
    }

    if (bookmarks.value.some((b: string) => b.startsWith(newNodePath))) {
      toastErrorHandler(
        new Error(
          t('sideToolbar.nodeLibraryTab.folderAlreadyExists', {
            name: newName,
          }),
        ),
      )
      return false
    }

    const outcome = await settingStore.set(
      BOOKMARK_SETTING_ID,
      bookmarks.value.map((b: string) =>
        b.startsWith(folderPath) ? b.replace(folderPath, newNodePath) : b,
      ),
    )
    if (outcome.status === 'refused') return false
    await renameBookmarkCustomization(folderPath, newNodePath)
    return true
  }

  const deleteBookmarkFolder = (folderNode: ComfyNodeDefImpl) =>
    unlessBookmarksSaving(() => deleteFolder(folderNode))

  const deleteFolder = async (folderNode: ComfyNodeDefImpl) => {
    if (!folderNode.isDummyFolder) {
      console.warn('Cannot delete non-folder node')
      return false
    }
    const folderPath = folderNode.nodePath
    const outcome = await settingStore.set(
      BOOKMARK_SETTING_ID,
      bookmarks.value.filter(
        (b: string) => b !== folderPath && !b.startsWith(folderPath),
      ),
    )
    if (outcome.status === 'refused') return false
    await deleteBookmarkCustomization(folderPath)
    return true
  }

  const bookmarksCustomization = computed<
    Record<string, BookmarkCustomization>
  >(() => settingStore.get('Comfy.NodeLibrary.BookmarksCustomization'))

  const updateBookmarkCustomization = async (
    nodePath: string,
    customization: BookmarkCustomization,
  ) => {
    const currentCustomization =
      nodePath in bookmarksCustomization.value
        ? bookmarksCustomization.value[nodePath]
        : {}
    const newCustomization = { ...currentCustomization, ...customization }

    // Remove attributes that are set to default values
    if (newCustomization.icon === defaultBookmarkIcon) {
      delete newCustomization.icon
    }
    if (newCustomization.color === defaultBookmarkColor) {
      delete newCustomization.color
    }

    // If the customization is empty, remove it entirely
    if (Object.keys(newCustomization).length === 0) {
      await deleteBookmarkCustomization(nodePath)
    } else {
      await settingStore.set('Comfy.NodeLibrary.BookmarksCustomization', {
        ...bookmarksCustomization.value,
        [nodePath]: newCustomization,
      })
    }
  }

  const deleteBookmarkCustomization = async (nodePath: string) => {
    await settingStore.set('Comfy.NodeLibrary.BookmarksCustomization', {
      ...bookmarksCustomization.value,
      [nodePath]: undefined,
    } as Record<string, BookmarkCustomization>)
  }

  const renameBookmarkCustomization = async (
    oldNodePath: string,
    newNodePath: string,
  ) => {
    const updatedCustomization = { ...bookmarksCustomization.value }
    if (oldNodePath in updatedCustomization) {
      updatedCustomization[newNodePath] = updatedCustomization[oldNodePath]
      delete updatedCustomization[oldNodePath]
    }
    await settingStore.set(
      'Comfy.NodeLibrary.BookmarksCustomization',
      updatedCustomization,
    )
  }

  const defaultBookmarkIcon = 'pi-bookmark-fill'
  const defaultBookmarkColor = '#a1a1aa'

  return {
    bookmarks,
    bookmarkedRoot,
    isBookmarked,
    toggleBookmark,
    addBookmark,
    addNewBookmarkFolder,
    renameBookmarkFolder,
    deleteBookmarkFolder,

    bookmarksCustomization,
    updateBookmarkCustomization,
    deleteBookmarkCustomization,
    renameBookmarkCustomization,
    defaultBookmarkIcon,
    defaultBookmarkColor,
  }
})
