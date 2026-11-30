import { describe, expect, it, vi } from 'vitest'

import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import { createDummyFolderNodeDef } from '@/stores/nodeDefStore'

const BOOKMARKS = 'Comfy.NodeLibrary.Bookmarks.V2'
const CUSTOMIZATION = 'Comfy.NodeLibrary.BookmarksCustomization'

describe('useNodeBookmarkStore', () => {
  it('omits bookmarks whose node definitions are no longer available', () => {
    useSettingStore().settingValues[BOOKMARKS] = ['MissingNode']

    const store = useNodeBookmarkStore()

    expect(store.bookmarkedRoot.children).toEqual([])
  })

  it.for([
    {
      action: 'rename',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.renameBookmarkFolder(
          createDummyFolderNodeDef('Folder/'),
          'Renamed'
        )
    },
    {
      action: 'delete',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.deleteBookmarkFolder(createDummyFolderNodeDef('Folder/'))
    }
  ])(
    'keeps the folder icon and color when the server refuses to $action the folder',
    async ({ run }) => {
      const settingStore = useSettingStore()
      const customization = { 'Folder/': { icon: 'pi-star', color: '#ff0000' } }
      settingStore.settingValues[BOOKMARKS] = ['Folder/']
      settingStore.settingValues[CUSTOMIZATION] = customization
      vi.spyOn(api, 'storeSetting').mockImplementation(
        async (key) =>
          new Response(null, { status: key === BOOKMARKS ? 413 : 200 })
      )

      await run(useNodeBookmarkStore())

      expect(settingStore.get(BOOKMARKS)).toEqual(['Folder/'])
      expect(settingStore.get(CUSTOMIZATION)).toEqual(customization)
    }
  )
})
