import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

import { syncEntities } from './syncUtil'

vi.mock(import('@/scripts/api'))

interface Entity {
  path: string
  modified: number
}

async function sync(
  dir: string,
  entityByPath: Record<string, Entity>,
  remote: { path: string; modified: number }[],
) {
  vi.mocked(api.listUserDataFullInfo).mockResolvedValue(
    remote.map((file) => ({ ...file, size: 1 })),
  )
  await syncEntities(
    dir,
    entityByPath,
    (file) => ({ path: file.path, modified: file.modified }),
    (entity, file) => {
      entity.modified = file.modified
    },
  )
  return entityByPath
}

describe(syncEntities, () => {
  it('adds remote files under the synced directory', async () => {
    const entities = await sync('dir', {}, [
      { path: 'a.json', modified: 1 },
      { path: 'b.json', modified: 2 },
    ])

    expect(Object.keys(entities)).toEqual(['dir/a.json', 'dir/b.json'])
  })

  it('keeps an existing entity and updates it from the remote listing', async () => {
    const existing = { path: 'dir/a.json', modified: 1 }
    const entities = await sync('dir', { 'dir/a.json': existing }, [
      { path: 'a.json', modified: 5 },
    ])

    expect(entities['dir/a.json']).toBe(existing)
    expect(existing.modified).toBe(5)
  })

  it('removes entities missing from the remote listing', async () => {
    const entities = await sync(
      'dir',
      {
        'dir/a.json': { path: 'dir/a.json', modified: 1 },
        'dir/b.json': { path: 'dir/b.json', modified: 2 },
      },
      [{ path: 'a.json', modified: 1 }],
    )

    expect(Object.keys(entities)).toEqual(['dir/a.json'])
  })

  it('lists the root directory without a path prefix', async () => {
    const entities = await sync('', {}, [{ path: 'a.json', modified: 1 }])

    expect(api.listUserDataFullInfo).toHaveBeenCalledWith('')
    expect(Object.keys(entities)).toEqual(['a.json'])
  })
})
