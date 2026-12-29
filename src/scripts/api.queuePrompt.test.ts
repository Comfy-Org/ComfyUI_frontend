import { zeroUuid } from '@comfyorg/graph-model/uuid'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { MockInstance } from 'vitest'

import { api } from '@/scripts/api'

function promptResponse() {
  return Response.json({ prompt_id: 'job-1', node_errors: {} })
}

function workflowWithId(id: string | undefined): ComfyWorkflowJSON {
  return {
    id,
    revision: 0,
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
    groups: [],
    extra: {},
    version: 0.4,
  }
}

describe('api queuePrompt workflow_metadata', () => {
  let fetchApiSpy: MockInstance<typeof api.fetchApi>

  beforeEach(() => {
    fetchApiSpy = vi.spyOn(api, 'fetchApi').mockResolvedValue(promptResponse())
  })

  async function postedBody(id: string | undefined) {
    await api.queuePrompt(0, {
      output: {},
      workflow: workflowWithId(id),
    })
    const [, init] = fetchApiSpy.mock.calls[0]
    if (typeof init?.body !== 'string')
      throw new Error('Expected JSON request body')
    return JSON.parse(init.body)
  }

  it.for([
    {
      name: 'a routable workflow id',
      id: '11111111-2222-3333-4444-555555555555',
    },
    { name: 'an id the server did not normalise', id: 'graph-7' },
  ])('sends $name as workflow_metadata', async ({ id }) => {
    expect(await postedBody(id)).toMatchObject({
      workflow_metadata: { workflow_id: id },
    })
  })

  it.for([
    { name: 'the all-zero sentinel', id: zeroUuid },
    { name: 'an absent id', id: undefined },
    { name: 'an empty id', id: '' },
  ])('omits workflow_metadata for $name', async ({ id }) => {
    expect(await postedBody(id)).not.toHaveProperty('workflow_metadata')
  })

  it('sends the originating tab instance with the workflow id when provided', async () => {
    await api.queuePrompt(
      0,
      { output: {}, workflow: workflowWithId('graph-7') },
      { workflowInstanceId: 'tab-1' },
    )
    const [, init] = fetchApiSpy.mock.calls[0]
    expect(JSON.parse(String(init?.body)).workflow_metadata).toEqual({
      workflow_id: 'graph-7',
      workflow_instance_id: 'tab-1',
    })
  })

  it('still carries the graph under extra_pnginfo when the id is withheld', async () => {
    const body = await postedBody(zeroUuid)

    expect(body.extra_data.extra_pnginfo.workflow.id).toBe(zeroUuid)
  })
})

describe('api queuePrompt cloud workflow ids', () => {
  let fetchApiSpy: MockInstance<typeof api.fetchApi>

  beforeEach(() => {
    fetchApiSpy = vi.spyOn(api, 'fetchApi').mockResolvedValue(promptResponse())
  })

  async function postedBody(cloudWorkflow?: {
    workflowId: string
    workflowVersionId?: string
  }) {
    await api.queuePrompt(
      0,
      { output: {}, workflow: workflowWithId('graph-1') },
      { cloudWorkflow },
    )
    const [, init] = fetchApiSpy.mock.calls[0]
    if (typeof init?.body !== 'string')
      throw new Error('Expected JSON request body')
    return JSON.parse(init.body)
  }

  it('sends the workflow and version ids at the top level', async () => {
    expect(
      await postedBody({ workflowId: 'wf-1', workflowVersionId: 'ver-2' }),
    ).toMatchObject({
      workflow_id: 'wf-1',
      workflow_version_id: 'ver-2',
      workflow_metadata: { workflow_id: 'graph-1' },
    })
  })

  it('sends only the workflow id when no version is loaded', async () => {
    const body = await postedBody({ workflowId: 'wf-1' })

    expect(body.workflow_id).toBe('wf-1')
    expect(body).not.toHaveProperty('workflow_version_id')
  })

  it('sends neither id without a cloud workflow', async () => {
    const body = await postedBody()

    expect(body).not.toHaveProperty('workflow_id')
    expect(body).not.toHaveProperty('workflow_version_id')
  })
})

describe('api queuePrompt loaded release', () => {
  let fetchApiSpy: MockInstance<typeof api.fetchApi>

  beforeEach(() => {
    fetchApiSpy = vi.spyOn(api, 'fetchApi').mockResolvedValue(promptResponse())
    onTestFinished(() => {
      delete api.loadedReleaseId
    })
  })

  async function postedHeaders() {
    await api.queuePrompt(0, { output: {}, workflow: workflowWithId('w-1') })
    const [, init] = fetchApiSpy.mock.calls[0]
    return init?.headers
  }

  it('names the release this page loaded', async () => {
    api.loadedReleaseId = 'r-2'

    expect(await postedHeaders()).toMatchObject({
      'Comfy-Loaded-Release': 'r-2',
    })
  })

  it('sends no release when the page loaded none', async () => {
    expect(await postedHeaders()).not.toHaveProperty('Comfy-Loaded-Release')
  })
})

describe('api queuePrompt workflow_path', () => {
  let fetchApiSpy: MockInstance<typeof api.fetchApi>

  beforeEach(() => {
    fetchApiSpy = vi.spyOn(api, 'fetchApi').mockResolvedValue(promptResponse())
  })

  async function postedBody(workflowPath: string | undefined) {
    await api.queuePrompt(
      0,
      { output: {}, workflow: workflowWithId('w-1') },
      { workflowPath },
    )
    const [, init] = fetchApiSpy.mock.calls[0]
    if (typeof init?.body !== 'string')
      throw new Error('Expected JSON request body')
    return JSON.parse(init.body)
  }

  it('sends the saved file path at the top level', async () => {
    expect(await postedBody('workflows/sub/a.json')).toMatchObject({
      workflow_path: 'workflows/sub/a.json',
    })
  })

  it('omits workflow_path when there is no path to report', async () => {
    expect(await postedBody(undefined)).not.toHaveProperty('workflow_path')
  })
})
