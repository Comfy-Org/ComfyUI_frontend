import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import {
  mirrorNameOf,
  workflowCopyApi,
} from '@/platform/workspace/projects/workflowCopyApi'

vi.mock(import('@comfyorg/api-client/webSessionFetch'), () => ({
  webSessionRequests: vi.fn(() => undefined),
  webSessionSend: vi.fn(async () => vi.fn()),
}))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {},
})

function row(id: string, name: string): WorkflowResponse {
  return {
    id,
    name,
    latest_version: 2,
    created_at: '2026-01-01T00:00:00Z',
    created_by: 'u-alice',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

afterEach(() => {
  setSelectedProjectId(undefined)
})

describe('mirrorNameOf', () => {
  it.for([
    { key: 'relight.json', name: 'relight' },
    { key: 'portraits/relight.json', name: 'portraits/relight' },
    { key: 'scene.app.json', name: 'scene.app' },
    { key: '.json', name: undefined },
    { key: 'portraits/.json', name: undefined },
    { key: 'portraits/...json', name: undefined },
    { key: 'notes.txt', name: undefined },
  ])('maps $key to $name', ({ key, name }) => {
    expect(mirrorNameOf(key)).toBe(name)
  })
})

function page(rows: WorkflowResponse[], hasMore = false) {
  return fromPartial<Awaited<ReturnType<typeof ingestApiClient.get>>>({
    data: { data: rows, pagination: { has_more: hasMore } },
  })
}

describe('workflowCopyApi.findMirror', () => {
  it('returns only an exact name match, looked up in the default project', async () => {
    setSelectedProjectId('proj-studio')
    const get = vi
      .spyOn(ingestApiClient, 'get')
      .mockResolvedValue(
        page([row('wf-1', 'relight v2'), row('wf-2', 'relight')]),
      )

    expect(await workflowCopyApi.findMirror('relight')).toEqual(
      row('wf-2', 'relight'),
    )
    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('/workflows'),
      expect.objectContaining({
        headers: { Authorization: 'Bearer token' },
        params: { name: 'relight', limit: 100, offset: 0 },
      }),
    )
    expect(get.mock.calls[0][1]).not.toHaveProperty('adapter')
  })

  it('pages past substring matches to find the exact one', async () => {
    const get = vi
      .spyOn(ingestApiClient, 'get')
      .mockResolvedValueOnce(page([row('wf-1', 'relight v2')], true))
      .mockResolvedValueOnce(page([row('wf-2', 'relight')]))

    expect(await workflowCopyApi.findMirror('relight')).toEqual(
      row('wf-2', 'relight'),
    )
    expect(get.mock.calls[1][1]).toMatchObject({
      params: { name: 'relight', limit: 100, offset: 100 },
    })
  })

  it('ignores a same-name row that already lives in a project', async () => {
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue(
      page([
        { ...row('wf-9', 'relight'), project_id: 'proj-brand' },
        row('wf-2', 'relight'),
      ]),
    )

    expect(await workflowCopyApi.findMirror('relight')).toEqual(
      row('wf-2', 'relight'),
    )
  })

  it('finds nothing when no row has exactly that name', async () => {
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue(
      page([row('wf-1', 'relight v2')]),
    )

    expect(await workflowCopyApi.findMirror('relight')).toBeUndefined()
  })
})

describe('workflowCopyApi.fork', () => {
  it('forks the latest version into the destination project', async () => {
    setSelectedProjectId('proj-studio')
    const post = vi
      .spyOn(ingestApiClient, 'post')
      .mockResolvedValue(fromPartial({ data: row('wf-9', 'relight') }))

    await workflowCopyApi.fork(row('wf-2', 'relight'), 'proj-brand')

    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/workflows/wf-2/fork'),
      { source_version: 2 },
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer token',
          'X-Comfy-Project-ID': 'proj-brand',
        },
      }),
    )
    expect(post.mock.calls[0][2]).not.toHaveProperty('adapter')
  })
})
