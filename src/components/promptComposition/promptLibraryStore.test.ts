import { describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { api } from '@/scripts/api'

import { usePromptLibraryStore } from './promptLibraryStore'

vi.mock(import('@/scripts/api'))

function storedLibrary(entries: { name: string; value: string }[]) {
  const file = { entries }
  vi.mocked(api.getUserData).mockImplementation(async () => Response.json(file))
  vi.mocked(api.storeUserData).mockImplementation(async (_path, data) => {
    Object.assign(file, data)
    return new Response(null, { status: 200 })
  })
  return file
}

describe('saved variable library', () => {
  it('renames an entry and keeps its value', async () => {
    const file = storedLibrary([
      { name: 'hat', value: 'beret' },
      { name: 'cat', value: 'tabby' },
    ])
    const library = usePromptLibraryStore()
    expect(await library.rename('hat', 'cap')).toBe(true)
    expect(file.entries).toEqual([
      { name: 'cap', value: 'beret' },
      { name: 'cat', value: 'tabby' },
    ])
    expect(library.entries).toEqual(file.entries)
  })

  it('refuses a rename onto another entry and leaves the library unchanged', async () => {
    const file = storedLibrary([
      { name: 'hat', value: 'beret' },
      { name: 'cat', value: 'tabby' },
    ])
    const library = usePromptLibraryStore()
    expect(await library.rename('hat', 'cat')).toBe(false)
    expect(api.storeUserData).not.toHaveBeenCalled()
    expect(file.entries.map(({ name }) => name)).toEqual(['hat', 'cat'])
    expect(useToast().toasts.at(-1)?.description).toBe(
      'A saved variable named cat already exists',
    )
  })

  it('deletes only the named entry', async () => {
    const file = storedLibrary([
      { name: 'hat', value: 'beret' },
      { name: 'cat', value: 'tabby' },
    ])
    expect(await usePromptLibraryStore().remove('hat')).toBe(true)
    expect(file.entries).toEqual([{ name: 'cat', value: 'tabby' }])
  })
})
