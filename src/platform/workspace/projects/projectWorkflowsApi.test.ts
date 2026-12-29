import {
  webSessionRequests,
  webSessionSend,
} from '@comfyorg/api-client/webSessionFetch'
import type {
  WorkflowResponse,
  WorkflowVersionContentResponse,
  WorkflowVersionResponse,
} from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosResponse } from 'axios'
import axios from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { projectWorkflowsApi } from '@/platform/workspace/projects/projectWorkflowsApi'
import { isAbortError } from '@/utils/typeGuardUtil'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/api-client/webSessionFetch'), () => ({
  webSessionRequests: vi.fn(() => undefined),
  webSessionSend: vi.fn(async () => vi.fn()),
}))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {},
})

function workflowRow(
  id: string,
  name: string,
  overrides: Partial<WorkflowResponse> = {},
): WorkflowResponse {
  return {
    id,
    name,
    latest_version: 2,
    project_id: 'proj-studio',
    created_at: '2026-01-01T00:00:00Z',
    created_by: 'u-alice',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function listPage(rows: WorkflowResponse[], hasMore = false) {
  return fromPartial<Awaited<ReturnType<typeof ingestApiClient.get>>>({
    data: {
      data: rows,
      pagination: { has_more: hasMore, limit: 100 },
    },
  })
}

function axiosErrorResponse(status: number, code: string, message: string) {
  return new axios.AxiosError(
    message,
    String(status),
    undefined,
    undefined,
    fromPartial<AxiosResponse>({
      status,
      data: { code, message },
      headers: {},
    }),
  )
}

afterEach(() => {
  setSelectedProjectId(undefined)
})

describe('projectWorkflowsApi', () => {
  it('lists all pages in the selected project with X-Comfy-Project-ID', async () => {
    setSelectedProjectId('proj-studio')
    const get = vi
      .spyOn(ingestApiClient, 'get')
      .mockResolvedValueOnce(listPage([workflowRow('wf-1', 'first')], true))
      .mockResolvedValueOnce(listPage([workflowRow('wf-2', 'second')], false))

    const result = await projectWorkflowsApi.list()

    expect(result).toEqual([
      workflowRow('wf-1', 'first'),
      workflowRow('wf-2', 'second'),
    ])
    expect(get).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/workflows'),
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer token',
          'X-Comfy-Project-ID': 'proj-studio',
        },
        params: { limit: 100, offset: 0 },
      }),
    )
    expect(get).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/workflows'),
      expect.objectContaining({
        params: { limit: 100, offset: 100 },
      }),
    )
  })

  it('creates a workflow in the selected project with X-Comfy-Project-ID', async () => {
    setSelectedProjectId('proj-studio')
    const created = workflowRow('wf-new', 'new-flow', { latest_version: 1 })
    const post = vi
      .spyOn(ingestApiClient, 'post')
      .mockResolvedValueOnce(fromPartial({ data: created }))

    const result = await projectWorkflowsApi.create({
      name: 'new-flow',
      workflow_json: { nodes: [] },
      default_view: 'workflow',
    })

    expect(result).toEqual(created)
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/workflows'),
      {
        name: 'new-flow',
        workflow_json: { nodes: [] },
        default_view: 'workflow',
      },
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer token',
          'X-Comfy-Project-ID': 'proj-studio',
        },
      }),
    )
  })

  it('reads workflow metadata and content without X-Comfy-Project-ID', async () => {
    setSelectedProjectId('proj-studio')
    const meta = workflowRow('wf-1', 'relight')
    const content: WorkflowVersionContentResponse = {
      id: 'ver-2',
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: { nodes: [] },
    }
    const get = vi
      .spyOn(ingestApiClient, 'get')
      .mockResolvedValueOnce(fromPartial({ data: meta }))
      .mockResolvedValueOnce(fromPartial({ data: content }))

    expect(await projectWorkflowsApi.get('wf-1')).toEqual(meta)
    expect(await projectWorkflowsApi.getContent('wf-1')).toEqual(content)

    expect(get).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/workflows/wf-1'),
      expect.objectContaining({ headers: { Authorization: 'Bearer token' } }),
    )
    expect(get).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/workflows/wf-1/content'),
      expect.objectContaining({ headers: { Authorization: 'Bearer token' } }),
    )
    expect(get.mock.calls[0][1]).not.toHaveProperty('adapter')
    expect(get.mock.calls[1][1]).not.toHaveProperty('adapter')
  })

  it('renames a workflow via PATCH without X-Comfy-Project-ID', async () => {
    setSelectedProjectId('proj-studio')
    const updated = workflowRow('wf-1', 'renamed')
    const patch = vi
      .spyOn(ingestApiClient, 'patch')
      .mockResolvedValueOnce(fromPartial({ data: updated }))

    expect(
      await projectWorkflowsApi.rename('wf-1', { name: 'renamed' }),
    ).toEqual(updated)
    expect(patch).toHaveBeenCalledWith(
      expect.stringContaining('/workflows/wf-1'),
      { name: 'renamed' },
      expect.objectContaining({ headers: { Authorization: 'Bearer token' } }),
    )
    expect(patch.mock.calls[0][2]).not.toHaveProperty('adapter')
  })

  it('saves a new version via POST /versions without X-Comfy-Project-ID', async () => {
    setSelectedProjectId('proj-studio')
    const version: WorkflowVersionResponse = {
      id: 'ver-3',
      version: 3,
      latest_version: 3,
      created_at: '2026-01-02T00:00:00Z',
      created_by: 'u-alice',
    }
    const post = vi
      .spyOn(ingestApiClient, 'post')
      .mockResolvedValueOnce(fromPartial({ data: version }))

    expect(
      await projectWorkflowsApi.saveVersion('wf-1', {
        base_version: 2,
        workflow_json: { nodes: [] },
      }),
    ).toEqual(version)
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/workflows/wf-1/versions'),
      { base_version: 2, workflow_json: { nodes: [] } },
      expect.objectContaining({ headers: { Authorization: 'Bearer token' } }),
    )
    expect(post.mock.calls[0][2]).not.toHaveProperty('adapter')
  })

  it('deletes a workflow via DELETE without X-Comfy-Project-ID', async () => {
    setSelectedProjectId('proj-studio')
    const del = vi
      .spyOn(ingestApiClient, 'delete')
      .mockResolvedValueOnce(fromPartial({ status: 204 }))

    await projectWorkflowsApi.remove('wf-1')

    expect(del).toHaveBeenCalledWith(
      expect.stringContaining('/workflows/wf-1'),
      expect.objectContaining({ headers: { Authorization: 'Bearer token' } }),
    )
    expect(del.mock.calls[0][1]).not.toHaveProperty('adapter')
  })

  it('forks a workflow into the target project via POST /fork', async () => {
    setSelectedProjectId('proj-studio')
    const forked = workflowRow('wf-copy', 'relight (Copy)', {
      latest_version: 1,
    })
    const post = vi
      .spyOn(ingestApiClient, 'post')
      .mockResolvedValueOnce(fromPartial({ data: forked }))

    expect(
      await projectWorkflowsApi.fork(
        'wf-1',
        { source_version: 2, name: 'relight (Copy)' },
        'proj-studio',
      ),
    ).toEqual(forked)
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/workflows/wf-1/fork'),
      { source_version: 2, name: 'relight (Copy)' },
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer token',
          'X-Comfy-Project-ID': 'proj-studio',
        },
      }),
    )
    expect(post.mock.calls[0][2]).not.toHaveProperty('adapter')
  })

  it.for([
    { code: 'permission_denied', message: 'Viewer cannot edit workflows' },
    { code: 'project_frozen', message: 'Project is frozen' },
  ])('preserves 403 $code as WorkspaceApiError', async ({ code, message }) => {
    setSelectedProjectId('proj-studio')
    vi.spyOn(ingestApiClient, 'patch').mockRejectedValueOnce(
      axiosErrorResponse(403, code, message),
    )

    await expect(
      projectWorkflowsApi.rename('wf-1', { name: 'blocked' }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof WorkspaceApiError &&
        err.status === 403 &&
        err.code === code &&
        err.message === `${message} (${code})`,
    )
  })

  it('preserves cancellation when the project changes during a web-session body read', async () => {
    setSelectedProjectId('proj-studio')
    vi.mocked(webSessionRequests).mockReturnValueOnce(fromPartial({}))
    vi.mocked(webSessionSend).mockResolvedValueOnce(async (_, { signal }) => {
      const response = new Response('{}')
      vi.spyOn(response, 'text').mockImplementation(async () => {
        setSelectedProjectId('proj-other')
        signal?.throwIfAborted()
        return '{}'
      })
      return response
    })

    await expect(projectWorkflowsApi.list()).rejects.toSatisfy((err: unknown) =>
      isAbortError(err),
    )
  })

  it('converts Axios cancellation into AbortError', async () => {
    setSelectedProjectId('proj-studio')
    vi.spyOn(ingestApiClient, 'get').mockRejectedValueOnce(
      new axios.CanceledError('The selected project changed'),
    )

    await expect(projectWorkflowsApi.list()).rejects.toSatisfy((err: unknown) =>
      isAbortError(err),
    )
  })

  it('tracks projects:action_refused for mutations and not for read operations', async () => {
    useProjectsStore().available = true
    setSelectedProjectId('proj-studio')
    vi.spyOn(ingestApiClient, 'get').mockRejectedValue(
      axiosErrorResponse(403, 'project_frozen', 'Project is frozen'),
    )

    await expect(projectWorkflowsApi.list()).rejects.toThrow()
    await expect(projectWorkflowsApi.get('wf-1')).rejects.toThrow()
    await expect(projectWorkflowsApi.getContent('wf-1')).rejects.toThrow()
    expect(useTelemetry()!.trackProjectsEvent).not.toHaveBeenCalled()

    vi.spyOn(ingestApiClient, 'patch').mockRejectedValueOnce(
      axiosErrorResponse(403, 'project_frozen', 'Project is frozen'),
    )
    vi.spyOn(ingestApiClient, 'post').mockRejectedValueOnce(
      axiosErrorResponse(403, 'permission_denied', 'Viewer cannot copy'),
    )

    await expect(
      projectWorkflowsApi.rename('wf-1', { name: 'blocked' }),
    ).rejects.toThrow()
    await expect(
      projectWorkflowsApi.fork('wf-1', { source_version: 1 }, 'proj-studio'),
    ).rejects.toThrow()

    expect(
      vi
        .mocked(useTelemetry()!.trackProjectsEvent)
        .mock.calls.map(([event]) => event),
    ).toEqual([
      {
        name: 'projects:action_refused',
        properties: { code: 'project_frozen', surface: 'workflows' },
      },
      {
        name: 'projects:action_refused',
        properties: { code: 'permission_denied', surface: 'workflow_copy' },
      },
    ])
  })
})
