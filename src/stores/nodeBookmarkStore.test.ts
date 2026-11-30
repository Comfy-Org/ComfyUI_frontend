import { describe, expect, it, vi } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import { createDummyFolderNodeDef } from '@/stores/nodeDefStore'

const BOOKMARKS = 'Comfy.NodeLibrary.Bookmarks.V2'
const CUSTOMIZATION = 'Comfy.NodeLibrary.BookmarksCustomization'
const FOLDER_LOOK = { icon: 'pi-star', color: '#ff0000' }

function nodeDefNamed(name: string) {
  return new ComfyNodeDefImpl({
    name,
    display_name: name,
    category: 'sampling',
    input: {},
    output: [],
    output_name: [],
    output_is_list: [],
    output_node: false,
    python_module: 'nodes',
    description: ''
  })
}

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

  it.for([
    {
      followUp: 'a rename',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.renameBookmarkFolder(
          createDummyFolderNodeDef('LongName/'),
          'Final'
        ),
      bookmarks: ['Final/', 'KSampler'],
      customization: { 'Final/': FOLDER_LOOK }
    },
    {
      followUp: 'a folder deletion',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.deleteBookmarkFolder(createDummyFolderNodeDef('LongName/')),
      bookmarks: ['KSampler'],
      customization: {}
    },
    {
      followUp: 'removing another bookmark',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.toggleBookmark(nodeDefNamed('KSampler')),
      bookmarks: ['Folder/'],
      customization: { 'Folder/': FOLDER_LOOK }
    }
  ])(
    'applies $followUp queued behind a refused folder rename and keeps the folder icon and color with its folder',
    async ({ run, bookmarks, customization }) => {
      const settingStore = useSettingStore()
      settingStore.settingValues[BOOKMARKS] = ['Folder/', 'KSampler']
      settingStore.settingValues[CUSTOMIZATION] = { 'Folder/': FOLDER_LOOK }
      const respondToLongName: Array<(response: Response) => void> = []
      vi.spyOn(api, 'storeSetting').mockImplementation((key, value) =>
        key === BOOKMARKS &&
        respondToLongName.length === 0 &&
        JSON.stringify(value).includes('LongName/')
          ? new Promise((resolve) => respondToLongName.push(resolve))
          : Promise.resolve(new Response(null, { status: 200 }))
      )
      const store = useNodeBookmarkStore()

      const refusedRename = store.renameBookmarkFolder(
        createDummyFolderNodeDef('Folder/'),
        'LongName'
      )
      await vi.waitFor(() => expect(respondToLongName).toHaveLength(1))
      const followUp = run(store)
      respondToLongName[0](new Response(null, { status: 413 }))
      await Promise.all([refusedRename, followUp])

      expect(settingStore.get(BOOKMARKS)).toEqual(bookmarks)
      expect(settingStore.get(CUSTOMIZATION)).toEqual(customization)
    }
  )
})
