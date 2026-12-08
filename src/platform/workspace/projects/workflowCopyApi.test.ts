import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ingestApiClient,
  setIngestApiAuth
} from '@/platform/remote/ingest/ingestApi'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import {
  mirrorNameOf,
  workflowCopyApi
} from '@/platform/workspace/projects/workflowCopyApi'

vi.mock(import('@comfyorg/api-client/webSessionFetch'), () => ({
  webSessionRequests: vi.fn(() => undefined),
  webSessionSend: vi.fn(async () => vi.fn())
}))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {}
})

function row(id: string, name: string): WorkflowResponse {
  return {
    id,
    name,
    latest_version: 2,
    created_at: '2026-01-01T00:00:00Z',
    created_by: 'u-alice',
    updated_at: '2026-01-01T00:00:00Z'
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
    { key: 'notes.txt', name: undefined }
  ])('maps $key to $name', ({ key, name }) => {
    expect(mirrorNameOf(key)).toBe(name)
  })
})

describe('workflowCopyApi.findMirror', () => {
  it('returns only an exact name match, looked up in the default project', async () => {
    setSelectedProjectId('proj-studio')
    const get = vi.spyOn(ingestApiClient, 'get').mockResolvedValue(
      fromPartial({
        data: { data: [row('wf-1', 'relight v2'), row('wf-2', 'relight')] }
      })
    )

    expect(await workflowCopyApi.findMirror('relight')).toEqual(
      row('wf-2', 'relight')
    )
    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('/workflows'),
      expect.objectContaining({
        headers: { Authorization: 'Bearer token' },
        params: { name: 'relight', limit: 100 }
      })
    )
  })

  it('finds nothing when no row has exactly that name', async () => {
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue(
      fromPartial({ data: { data: [row('wf-1', 'relight v2')] } })
    )

    expect(await workflowCopyApi.findMirror('relight')).toBeUndefined()
  })
})

describe('workflowCopyApi.fork', () => {
  it('forks the latest version into the destination project', async () => {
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
          'X-Comfy-Project-ID': 'proj-brand'
        }
      })
    )
  })
})
