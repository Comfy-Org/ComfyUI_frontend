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

  it('keeps the folder icon and color with the folder when a refused rename overlaps a later rename', async () => {
    const settingStore = useSettingStore()
    const customization = { icon: 'pi-star', color: '#ff0000' }
    settingStore.settingValues[BOOKMARKS] = ['Folder/']
    settingStore.settingValues[CUSTOMIZATION] = { 'Folder/': customization }
    const refuseLongName: Array<(response: Response) => void> = []
    vi.spyOn(api, 'storeSetting').mockImplementation((key, value) =>
      key === BOOKMARKS && JSON.stringify(value).includes('LongName/')
        ? new Promise((resolve) => refuseLongName.push(resolve))
        : Promise.resolve(new Response(null, { status: 200 }))
    )
    const store = useNodeBookmarkStore()

    const first = store.renameBookmarkFolder(
      createDummyFolderNodeDef('Folder/'),
      'LongName'
    )
    await vi.waitFor(() => expect(refuseLongName).toHaveLength(1))
    const second = store.renameBookmarkFolder(
      createDummyFolderNodeDef('LongName/'),
      'Final'
    )
    refuseLongName[0](new Response(null, { status: 413 }))
    await Promise.all([first, second])

    const [folder] = settingStore.get(BOOKMARKS)
    expect(settingStore.get(BOOKMARKS)).toHaveLength(1)
    expect(settingStore.get(CUSTOMIZATION)).toEqual({ [folder]: customization })
  })
})
