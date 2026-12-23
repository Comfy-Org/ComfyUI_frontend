import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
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
    description: '',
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
          'Renamed',
        ),
    },
    {
      action: 'delete',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.deleteBookmarkFolder(createDummyFolderNodeDef('Folder/')),
    },
  ])(
    'keeps the folder icon and color when the server refuses to $action the folder',
    async ({ run }) => {
      const settingStore = useSettingStore()
      const customization = { 'Folder/': { icon: 'pi-star', color: '#ff0000' } }
      settingStore.settingValues[BOOKMARKS] = ['Folder/']
      settingStore.settingValues[CUSTOMIZATION] = customization
      vi.spyOn(api, 'storeSetting').mockImplementation(
        async (key) =>
          new Response(null, { status: key === BOOKMARKS ? 413 : 200 }),
      )

      await run(useNodeBookmarkStore())

      expect(settingStore.get(BOOKMARKS)).toEqual(['Folder/'])
      expect(settingStore.get(CUSTOMIZATION)).toEqual(customization)
    },
  )

  function holdFirstLongNameSave() {
    const respondToLongName: Array<(response: Response) => void> = []
    vi.spyOn(api, 'storeSetting').mockImplementation((key, value) =>
      key === BOOKMARKS &&
      respondToLongName.length === 0 &&
      JSON.stringify(value).includes('LongName/')
        ? new Promise((resolve) => respondToLongName.push(resolve))
        : Promise.resolve(new Response(null, { status: 200 })),
    )
    return respondToLongName
  }

  it.for([
    {
      action: 'rename another folder to the same name',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.renameBookmarkFolder(
          createDummyFolderNodeDef('Other/'),
          'LongName',
        ),
    },
    {
      action: 'delete the renamed folder',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.deleteBookmarkFolder(createDummyFolderNodeDef('LongName/')),
    },
    {
      action: 'add a folder inside the renamed folder',
      run: (store: ReturnType<typeof useNodeBookmarkStore>) =>
        store.addNewBookmarkFolder(
          createDummyFolderNodeDef('LongName/'),
          'Child',
        ),
    },
  ])(
    'refuses to $action while a folder rename is still saving',
    async ({ run }) => {
      const settingStore = useSettingStore()
      settingStore.settingValues[BOOKMARKS] = ['Folder/', 'Other/', 'KSampler']
      settingStore.settingValues[CUSTOMIZATION] = {
        'Folder/': FOLDER_LOOK,
        'Other/': FOLDER_LOOK,
      }
      const respondToLongName = holdFirstLongNameSave()
      const store = useNodeBookmarkStore()

      const refusedRename = store.renameBookmarkFolder(
        createDummyFolderNodeDef('Folder/'),
        'LongName',
      )
      await vi.waitFor(() => expect(respondToLongName).toHaveLength(1))
      const edit = run(store)
      respondToLongName[0](new Response(null, { status: 413 }))
      await refusedRename

      await expect(edit).rejects.toThrow()
      expect(settingStore.get(BOOKMARKS)).toEqual([
        'Folder/',
        'Other/',
        'KSampler',
      ])
      expect(settingStore.get(CUSTOMIZATION)).toEqual({
        'Folder/': FOLDER_LOOK,
        'Other/': FOLDER_LOOK,
      })
    },
  )

  it('removes a bookmark queued behind a refused folder rename and keeps the folder icon and color with its folder', async () => {
    const settingStore = useSettingStore()
    settingStore.settingValues[BOOKMARKS] = ['Folder/', 'KSampler']
    settingStore.settingValues[CUSTOMIZATION] = { 'Folder/': FOLDER_LOOK }
    const respondToLongName = holdFirstLongNameSave()
    const store = useNodeBookmarkStore()

    const refusedRename = store.renameBookmarkFolder(
      createDummyFolderNodeDef('Folder/'),
      'LongName',
    )
    await vi.waitFor(() => expect(respondToLongName).toHaveLength(1))
    const removal = store.toggleBookmark(nodeDefNamed('KSampler'))
    respondToLongName[0](new Response(null, { status: 413 }))
    await Promise.all([refusedRename, removal])

    expect(settingStore.get(BOOKMARKS)).toEqual(['Folder/'])
    expect(settingStore.get(CUSTOMIZATION)).toEqual({ 'Folder/': FOLDER_LOOK })
  })
})

const folder = (nodePath: string) =>
  fromPartial<ComfyNodeDefImpl>({
    category: nodePath.slice(0, -1),
    nodePath,
    isDummyFolder: true,
  })

const nonFolder = fromPartial<ComfyNodeDefImpl>({
  category: '',
  nodePath: 'KSampler',
  isDummyFolder: false,
})

describe('node bookmark folder commands', () => {
  beforeEach(() => {
    const settingStore = useSettingStore()
    settingStore.settingValues['Comfy.NodeLibrary.Bookmarks.V2'] = [
      'Folder/',
      'Folder/KSampler',
      'Existing/',
    ]
    settingStore.settingValues['Comfy.NodeLibrary.BookmarksCustomization'] = {}
    vi.spyOn(settingStore, 'set').mockResolvedValue({ status: 'saved' })
  })

  it.for([
    {
      name: 'non-folder node',
      error: 'Only bookmark folders can be renamed.',
      command: () =>
        useNodeBookmarkStore().renameBookmarkFolder(nonFolder, 'Renamed'),
    },
    {
      name: 'invalid name',
      error: 'Folder names cannot contain "/".',
      command: () =>
        useNodeBookmarkStore().renameBookmarkFolder(
          folder('Folder/'),
          'Invalid/Name',
        ),
    },
    {
      name: 'duplicate destination',
      error: 'A folder named "Existing" already exists.',
      command: () =>
        useNodeBookmarkStore().renameBookmarkFolder(
          folder('Folder/'),
          'Existing',
        ),
    },
  ])('does not persist a rename with $name', async ({ command, error }) => {
    const settingStore = useSettingStore()
    const originalBookmarks = [
      ...(settingStore.settingValues['Comfy.NodeLibrary.Bookmarks.V2'] ?? []),
    ]
    await expect(command()).resolves.toBe(false)
    expect(
      settingStore.settingValues['Comfy.NodeLibrary.Bookmarks.V2'],
    ).toEqual(originalBookmarks)
    expect(settingStore.set).not.toHaveBeenCalled()
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({ kind: 'error', description: error }),
    )
  })

  it('does not persist a non-folder deletion', async () => {
    const settingStore = useSettingStore()
    const originalBookmarks = [
      ...(settingStore.settingValues['Comfy.NodeLibrary.Bookmarks.V2'] ?? []),
    ]

    await expect(
      useNodeBookmarkStore().deleteBookmarkFolder(nonFolder),
    ).resolves.toBe(false)

    expect(
      settingStore.settingValues['Comfy.NodeLibrary.Bookmarks.V2'],
    ).toEqual(originalBookmarks)
    expect(settingStore.set).not.toHaveBeenCalled()
  })

  it('accepts an unchanged folder name without persisting', async () => {
    const settingStore = useSettingStore()
    await expect(
      useNodeBookmarkStore().renameBookmarkFolder(folder('Folder/'), 'Folder'),
    ).resolves.toBe(true)
    expect(settingStore.set).not.toHaveBeenCalled()
  })

  it('persists a successful folder rename', async () => {
    const settingStore = useSettingStore()
    await expect(
      useNodeBookmarkStore().renameBookmarkFolder(folder('Folder/'), 'Renamed'),
    ).resolves.toBe(true)
    expect(settingStore.set).toHaveBeenNthCalledWith(
      1,
      'Comfy.NodeLibrary.Bookmarks.V2',
      ['Renamed/', 'Renamed/KSampler', 'Existing/'],
    )
  })

  it('persists a successful folder deletion', async () => {
    const settingStore = useSettingStore()
    await expect(
      useNodeBookmarkStore().deleteBookmarkFolder(folder('Folder/')),
    ).resolves.toBe(true)
    expect(settingStore.set).toHaveBeenNthCalledWith(
      1,
      'Comfy.NodeLibrary.Bookmarks.V2',
      ['Existing/'],
    )
  })
})
