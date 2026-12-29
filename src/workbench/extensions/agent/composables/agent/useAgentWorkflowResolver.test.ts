import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, reactive } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import type { CloudWorkflowEntry } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { AgentApiError } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { CloudWorkflowListing } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentWorkflowResolver } from './useAgentWorkflowResolver'

function workflow(
  path: string,
  filename: string,
  overrides: Partial<ComfyWorkflow> = {},
) {
  return fromPartial<ComfyWorkflow>({
    path,
    filename,
    suffix: 'json',
    isTemporary: false,
    ...overrides,
  })
}

function setup(
  open: ComfyWorkflow[],
  cloud: CloudWorkflowEntry[] = [],
  closed: ComfyWorkflow[] = [],
) {
  const workflows = reactive({
    openWorkflows: open,
    workflows: [...open, ...closed],
    getWorkflowByPath(path: string): ComfyWorkflow | null {
      return this.workflows.find((candidate) => candidate.path === path) ?? null
    },
  })
  const bindings = useAgentWorkflowTabBindingStore()
  const listCloudWorkflows = vi.fn(
    async (_options?: {
      signal?: AbortSignal
      name?: string
    }): Promise<CloudWorkflowListing> => listing(cloud),
  )
  const getCloudWorkflow = vi.fn(
    async (workflowId: string): Promise<WorkflowResponse> =>
      cloudRow(workflowId),
  )
  const getWorkflowSidebarFile = vi.fn(async (workflowId: string) => ({
    path: `workflows/${workflowId}.json`,
  }))
  const getWorkflowDraft = vi.fn(
    async (_workflowId: string): Promise<Record<string, unknown>> => {
      throw new AgentApiError('no draft', 404, undefined)
    },
  )
  const getWorkflowContent = vi.fn(
    async (_workflowId: string): Promise<Record<string, unknown>> => {
      throw new AgentApiError('no version', 404, undefined)
    },
  )
  const resolver = useAgentWorkflowResolver({
    workflows,
    bindings,
    listCloudWorkflows,
    getCloudWorkflow,
    getWorkflowDraft,
    getWorkflowContent,
    getWorkflowSidebarFile,
  })
  return {
    workflows,
    bindings,
    listCloudWorkflows,
    getCloudWorkflow,
    getWorkflowSidebarFile,
    getWorkflowDraft,
    getWorkflowContent,
    resolver,
  }
}

function listing(
  entries: CloudWorkflowEntry[],
  complete = true,
): CloudWorkflowListing {
  return { entries, complete }
}

function cloudRow(id: string): WorkflowResponse {
  return {
    id,
    latest_version: 0,
    created_by: 'user-1',
    created_at: '2026-09-11T10:00:00Z',
    updated_at: '2026-09-11T10:00:00Z',
  }
}

describe('Agent workflow resolution', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  describe('workflowNameFor', () => {
    it('returns the saved workflow name once the cloud listing resolves it', async () => {
      const { resolver } = setup(
        [],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )
      await resolver.refreshCloudWorkflowIds()

      expect(resolver.workflowNameFor({ workflowId: 'cloud-portrait' })).toBe(
        'Portrait',
      )
    })

    it('returns undefined, never the raw id, while the listing is pending', () => {
      const { resolver } = setup(
        [],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )

      expect(
        resolver.workflowNameFor({ workflowId: 'cloud-portrait' }),
      ).toBeUndefined()
    })

    it.for([
      { case: 'unresolved id', workflowId: 'cloud-other' },
      { case: 'no workflow id', workflowId: undefined },
    ])('returns undefined, never the raw id, for $case', async (row) => {
      const { resolver } = setup(
        [],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )
      await resolver.refreshCloudWorkflowIds()

      expect(
        resolver.workflowNameFor({ workflowId: row.workflowId }),
      ).toBeUndefined()
    })

    it('does not name a workflow after the listing forgot it', async () => {
      const { resolver } = setup(
        [],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )
      await resolver.refreshCloudWorkflowIds()
      resolver.forgetCloudWorkflowId('cloud-portrait')

      expect(
        resolver.workflowNameFor({ workflowId: 'cloud-portrait' }),
      ).toBeUndefined()
    })
  })

  it.for(['cold', 'closed', 'forgotten'])(
    'does not use cached open resolution for a %s target despite its binding',
    async (state) => {
      const target = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, bindings, workflows } = setup(
        [target],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )
      bindings.bind('cloud-portrait', target.path)
      if (state !== 'cold') {
        await resolver.refreshCloudWorkflowIds()
        expect(resolver.cachedOpenWorkflowFor('cloud-portrait')).toBe(
          workflows.openWorkflows[0],
        )
      }
      if (state === 'closed') workflows.openWorkflows = []
      if (state === 'forgotten')
        resolver.forgetCloudWorkflowId('cloud-portrait')

      expect(resolver.cachedOpenWorkflowFor('cloud-portrait')).toBeNull()
    },
  )

  it('does not resolve a new temporary tab through a reused persisted path', () => {
    const { resolver, bindings, workflows } = setup([
      workflow('workflows/scratch.json', 'Scratch', { isTemporary: true }),
    ])
    bindings.bind('stale-cloud-id', 'workflows/scratch.json')
    expect(resolver.cloudIdFor(workflows.openWorkflows[0])).toBeUndefined()
    expect(resolver.boundOrOpenWorkflowFor('stale-cloud-id')).toBeNull()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { tabPath: 'workflows/scratch.json', name: 'Scratch' },
    ])
  })

  it('uses unique saved names ahead of old bindings and re-evaluates renamed workflows', async () => {
    const { resolver, workflows, bindings } = setup(
      [workflow('workflows/local.json', 'Portrait')],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
    )
    const tab = workflows.openWorkflows[0]
    bindings.bind('old-binding', tab.path)
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.cloudIdFor(tab)).toBe('cloud-portrait')
    tab.filename = 'Renamed'
    expect(resolver.cloudIdFor(tab)).toBe('old-binding')
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'old-binding', name: 'Renamed' },
      { id: 'cloud-portrait', name: 'Portrait' },
    ])
    expect(bindings.workflowIdFor(tab.path)).toBe('old-binding')
  })

  it('does not infer identity from duplicate local names, duplicate Cloud names or temporary tabs', async () => {
    const { resolver, workflows, bindings } = setup(
      [
        workflow('a/shared.json', 'Shared'),
        workflow('b/shared.json', 'Shared'),
        workflow('workflows/ambiguous.json', 'Ambiguous'),
        workflow('workflows/scratch.json', 'Scratch', { isTemporary: true }),
      ],
      [
        { id: 'cloud-shared', name: 'Shared' },
        { id: 'cloud-ambiguous-1', name: 'Ambiguous' },
        { id: 'cloud-ambiguous-2', name: 'Ambiguous' },
        { id: 'cloud-scratch', name: 'Scratch' },
        { id: 'cloud-nameless' },
      ],
    )
    await resolver.refreshCloudWorkflowIds()
    expect(workflows.openWorkflows.map(resolver.cloudIdFor)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
    bindings.bind('explicit-shared', workflows.openWorkflows[0].path)
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { tabPath: 'workflows/scratch.json', name: 'Scratch' },
      { id: 'explicit-shared', name: 'Shared' },
      { id: 'cloud-ambiguous-1', name: 'Ambiguous' },
      { id: 'cloud-ambiguous-2', name: 'Ambiguous' },
      { id: 'cloud-scratch', name: 'Scratch' },
      { id: 'cloud-shared', name: 'Shared' },
    ])
    expect(resolver.storedWorkflowFor('cloud-shared')).toBeNull()
    expect(resolver.boundOrOpenWorkflowFor('cloud-ambiguous-1')).toBeNull()
    expect(resolver.cachedOpenWorkflowFor('cloud-shared')).toBeNull()
    expect(resolver.cachedOpenWorkflowFor('cloud-ambiguous-1')).toBeNull()
  })

  it('guards persistedCloudIdFor name fallback when multiple saved workflows share a stripped name', async () => {
    const openShared = workflow('a/shared.json', 'Shared')
    const closedShared = workflow('b/shared.json', 'Shared')
    const closedUnique = workflow('workflows/unique.json', 'Unique')
    const scratch = workflow('workflows/scratch.json', 'Unique', {
      isTemporary: true,
    })
    const { resolver, bindings } = setup(
      [openShared, scratch],
      [
        { id: 'cloud-shared', name: 'Shared' },
        { id: 'cloud-unique', name: 'Unique' },
      ],
      [closedShared, closedUnique],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.persistedCloudIdFor(closedUnique)).toBe('cloud-unique')
    expect(resolver.persistedCloudIdFor(scratch)).toBeUndefined()
    expect(resolver.persistedCloudIdFor(openShared)).toBeUndefined()
    expect(resolver.persistedCloudIdFor(closedShared)).toBeUndefined()

    bindings.bind('cloud-shared', openShared.path)
    expect(resolver.persistedCloudIdFor(openShared)).toBe('cloud-shared')
    expect(resolver.persistedCloudIdFor(closedShared)).toBeUndefined()
  })

  it('does not use the saved-name fallback in persistedCloudIdFor while the workflow listing is incomplete', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const other = workflow('workflows/other.json', 'Other')
    const { resolver, bindings, listCloudWorkflows } = setup(
      [portrait],
      [],
      [other],
    )
    listCloudWorkflows.mockResolvedValueOnce(
      listing(
        [
          { id: 'cloud-portrait-other', name: 'Portrait' },
          { id: 'cloud-other', name: 'Other' },
        ],
        false,
      ),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('incomplete')

    expect(resolver.persistedCloudIdFor(portrait)).toBeUndefined()
    expect(resolver.persistedCloudIdFor(other)).toBeUndefined()

    bindings.bind('cloud-portrait-right', portrait.path)
    expect(resolver.persistedCloudIdFor(portrait)).toBe('cloud-portrait-right')

    listCloudWorkflows.mockResolvedValueOnce(
      listing([
        { id: 'cloud-portrait-other', name: 'Portrait' },
        { id: 'cloud-other', name: 'Other' },
      ]),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('complete')
    expect(resolver.persistedCloudIdFor(other)).toBe('cloud-other')
  })

  it('does not name-match a tab to a Cloud workflow while the listing is partial', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const { resolver, bindings, listCloudWorkflows } = setup([portrait])
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-portrait-a', name: 'Portrait' }], false),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('incomplete')

    expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    expect(resolver.openTabsSnapshot()).toBeUndefined()
    expect(resolver.openWorkflowFor('cloud-portrait-a')).toBeNull()

    bindings.bind('cloud-portrait-b', portrait.path)
    expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait-b')

    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-portrait-a', name: 'Portrait' }]),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('complete')
    expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait-a')
  })

  it('resolves neither lookup direction through a name only a partial listing has seen', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const { resolver, listCloudWorkflows } = setup([portrait])
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-portrait-a', name: 'Portrait' }], false),
    )
    await resolver.refreshCloudWorkflowListing()

    expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    expect(resolver.boundOrOpenWorkflowFor('cloud-portrait-a')).toBeNull()
    expect(resolver.storedWorkflowFor('cloud-portrait-a')).toBeNull()
    expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
  })

  it('refuses an unbound saved tab after a partial listing even with no same-named entry', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const { resolver, listCloudWorkflows } = setup([portrait])
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-other', name: 'Other' }], false),
    )
    await resolver.refreshCloudWorkflowListing()

    expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
    expect(
      resolver.cloudIdAmbiguous(
        workflow('workflows/new.json', 'New', { isTemporary: true }),
      ),
    ).toBe(false)
  })

  it('keeps names the last complete listing confirmed through a transient partial listing', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const { resolver, listCloudWorkflows } = setup(
      [portrait],
      [
        { id: 'cloud-portrait', name: 'Portrait' },
        { id: 'cloud-other', name: 'Other' },
      ],
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('complete')
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-other', name: 'Other' }], false),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('incomplete')

    expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')
    expect(resolver.boundOrOpenWorkflowFor('cloud-portrait')?.path).toBe(
      portrait.path,
    )
    expect(resolver.cloudIdAmbiguous(portrait)).toBe(false)
  })

  it.for([
    {
      title: 'a second id under the confirmed name',
      entries: [{ id: 'cloud-portrait-b', name: 'Portrait' }],
    },
    {
      title: 'the confirmed id under another name',
      entries: [{ id: 'cloud-portrait', name: 'Renamed' }],
    },
  ])(
    'withdraws a confirmed name when a partial listing shows $title',
    async ({ entries }) => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup(
        [portrait],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows.mockResolvedValueOnce(listing(entries, false))
      await resolver.refreshCloudWorkflowListing()

      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(resolver.boundOrOpenWorkflowFor('cloud-portrait')).toBeNull()
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
    },
  )

  describe('looking up a saved tab by name', () => {
    it('finds the single exact match when the full listing stopped short', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows.mockResolvedValueOnce(
        listing([
          { id: 'cloud-portrait', name: 'Portrait' },
          { id: 'cloud-portrait-2', name: 'Portrait 2' },
        ]),
      )

      expect(await resolver.lookUpSavedCloudId(portrait)).toBe('cloud-portrait')
      expect(listCloudWorkflows).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'Portrait' }),
      )
    })

    it.for([
      {
        title: 'two exact matches',
        result: listing([
          { id: 'cloud-portrait-a', name: 'Portrait' },
          { id: 'cloud-portrait-b', name: 'Portrait' },
        ]),
      },
      {
        title: 'an incomplete search',
        result: listing([{ id: 'cloud-portrait', name: 'Portrait' }], false),
      },
    ])('finds nothing for $title', async ({ result }) => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows.mockResolvedValueOnce(result)

      expect(await resolver.lookUpSavedCloudId(portrait)).toBeUndefined()
    })

    it('keeps a confirmed id when the search is refused', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup(
        [portrait],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows.mockResolvedValueOnce(
        listing([{ id: 'cloud-portrait', name: 'Portrait' }], false),
      )

      expect(await resolver.lookUpSavedCloudId(portrait)).toBeUndefined()
      expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')
      expect(resolver.boundOrOpenWorkflowFor('cloud-portrait')).toBe(
        resolver.openWorkflowFor('cloud-portrait'),
      )
    })

    async function heldLookup(portrait: ComfyWorkflow) {
      const setupResult = setup([portrait])
      setupResult.listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await setupResult.resolver.refreshCloudWorkflowListing()
      let deliver!: (result: CloudWorkflowListing) => void
      setupResult.listCloudWorkflows.mockReturnValueOnce(
        new Promise<CloudWorkflowListing>((resolve) => {
          deliver = resolve
        }),
      )
      const lookup = setupResult.resolver.lookUpSavedCloudId(portrait)
      return { ...setupResult, lookup, deliver }
    }

    it('never binds another workflow after the tab is renamed mid-lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { workflows, lookup, deliver } = await heldLookup(portrait)
      workflows.openWorkflows[0].filename = 'Landscape'
      deliver(
        listing([
          { id: 'cloud-old-name', name: 'Portrait' },
          { id: 'cloud-landscape', name: 'Landscape' },
        ]),
      )

      expect(await lookup).toBeUndefined()
    })

    it('drops the result when another saved tab takes the name mid-lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { workflows, lookup, deliver } = await heldLookup(portrait)
      workflows.workflows.push(workflow('workflows/second.json', 'Portrait'))
      deliver(listing([{ id: 'cloud-portrait', name: 'Portrait' }]))

      expect(await lookup).toBeUndefined()
    })

    it('drops an id the server refused mid-lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, lookup, deliver } = await heldLookup(portrait)
      resolver.forgetCloudWorkflowId('cloud-portrait')
      deliver(listing([{ id: 'cloud-portrait', name: 'Portrait' }]))

      expect(await lookup).toBeUndefined()
    })

    it('drops an id already bound to another open tab', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const other = workflow('workflows/other.json', 'Other')
      const setupResult = setup([portrait, other])
      setupResult.listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await setupResult.resolver.refreshCloudWorkflowListing()
      setupResult.bindings.bind('cloud-portrait', other.path)
      setupResult.listCloudWorkflows.mockResolvedValueOnce(
        listing([{ id: 'cloud-portrait', name: 'Portrait' }]),
      )

      expect(
        await setupResult.resolver.lookUpSavedCloudId(portrait),
      ).toBeUndefined()
    })

    it('drops the result when a complete walk confirms another id mid-lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows, lookup, deliver } =
        await heldLookup(portrait)
      listCloudWorkflows.mockResolvedValueOnce(
        listing([{ id: 'cloud-walked', name: 'Portrait' }]),
      )
      await resolver.refreshCloudWorkflowListing()
      deliver(listing([{ id: 'cloud-looked-up', name: 'Portrait' }]))

      expect(await lookup).toBeUndefined()
      expect(resolver.cloudIdFor(portrait)).toBe('cloud-walked')
    })

    it('drops the result when a newer listing names the id differently mid-lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows, lookup, deliver } =
        await heldLookup(portrait)
      listCloudWorkflows.mockResolvedValueOnce(
        listing([{ id: 'cloud-x', name: 'Landscape' }]),
      )
      await resolver.refreshCloudWorkflowListing()
      deliver(listing([{ id: 'cloud-x', name: 'Portrait' }]))

      expect(await lookup).toBeUndefined()
      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    })

    it('drops the result when a partial listing finishes mid-lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows, lookup, deliver } =
        await heldLookup(portrait)
      listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await resolver.refreshCloudWorkflowListing()
      deliver(listing([{ id: 'cloud-portrait', name: 'Portrait' }]))

      expect(await lookup).toBeUndefined()
      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    })

    it('keeps the result when a listing that is still pending mid-lookup never published', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows, lookup, deliver } =
        await heldLookup(portrait)
      let settleListing: (value: ReturnType<typeof listing>) => void = () => {}
      listCloudWorkflows.mockReturnValueOnce(
        new Promise((resolve) => {
          settleListing = resolve
        }),
      )
      const refresh = resolver.refreshCloudWorkflowListing()
      try {
        deliver(listing([{ id: 'cloud-portrait', name: 'Portrait' }]))

        expect(await lookup).toBe('cloud-portrait')
      } finally {
        settleListing(listing([]))
        await refresh
      }
    })

    it('aborts the search and returns nothing when the panel is disposed', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const scope = effectScope()
      const setupResult = scope.run(() => setup([portrait]))!
      setupResult.listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await setupResult.resolver.refreshCloudWorkflowListing()
      let signal: AbortSignal | undefined
      setupResult.listCloudWorkflows.mockImplementationOnce(
        (options) =>
          new Promise((_, reject) => {
            signal = options?.signal
            signal?.addEventListener('abort', () => reject(signal?.reason))
          }),
      )
      const lookup = setupResult.resolver.lookUpSavedCloudId(portrait)
      scope.stop()

      expect(await lookup).toBeUndefined()
      expect(signal?.aborted).toBe(true)
      expect(reportError).not.toHaveBeenCalled()
    })

    it('remembers the found id so a send need not search again', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows.mockResolvedValueOnce(listing([], false))
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows.mockResolvedValueOnce(
        listing([{ id: 'cloud-portrait', name: 'Portrait' }]),
      )

      await resolver.lookUpSavedCloudId(portrait)

      expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(false)
    })

    it('confirms no id for a tab when the first page fails', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows.mockRejectedValueOnce(new Error('first page failed'))

      expect(await resolver.refreshCloudWorkflowListing()).toBe('failed')
      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(await resolver.lookUpSavedCloudId(portrait)).toBeUndefined()
      expect(listCloudWorkflows).toHaveBeenCalledOnce()
    })

    it('withdraws a confirmed id that a partial listing shows without a name', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup(
        [portrait],
        [{ id: 'cloud-portrait', name: 'Portrait' }],
      )
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows.mockResolvedValueOnce(
        listing([{ id: 'cloud-portrait' }], false),
      )
      await resolver.refreshCloudWorkflowListing()

      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    })

    it('does not search while the full listing is complete', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      await resolver.refreshCloudWorkflowListing()

      expect(await resolver.lookUpSavedCloudId(portrait)).toBeUndefined()
      expect(listCloudWorkflows).toHaveBeenCalledOnce()
    })
  })

  it('distinguishes open references from stored and explicitly bound closed workflows', async () => {
    const { resolver, workflows, bindings } = setup(
      [workflow('workflows/a.json', 'A')],
      [
        { id: 'cloud-a', name: 'A' },
        { id: 'cloud-b', name: 'B' },
      ],
      [workflow('workflows/b.json', 'B')],
    )
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.openWorkflowFor('cloud-a')).toBe(workflows.openWorkflows[0])
    expect(resolver.openWorkflowFor('cloud-b')).toBeNull()
    expect(resolver.boundOrOpenWorkflowFor('cloud-b')).toBeNull()
    expect(resolver.storedWorkflowFor('cloud-b')).toBe(workflows.workflows[1])
    bindings.bind('cloud-b', 'workflows/b.json')
    expect(resolver.boundOrOpenWorkflowFor('cloud-b')).toBe(
      workflows.workflows[1],
    )
    expect(resolver.openWorkflowFor('cloud-b')).toBeNull()
  })

  it('keeps editor snapshot order and consistent app reference names', async () => {
    const { resolver, workflows } = setup(
      [
        workflow('workflows/app.app.json', 'Portrait', { suffix: 'app.json' }),
        workflow('workflows/plain.json', 'Portrait'),
        workflow('workflows/unknown.json', 'Unknown'),
      ],
      [
        { id: 'cloud-app', name: 'Portrait.app' },
        { id: 'cloud-graph', name: 'Portrait' },
      ],
    )
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.openTabsSnapshot()).toEqual({
      open_tabs: [
        { workflow_id: 'cloud-app', name: 'Portrait.app' },
        { workflow_id: 'cloud-graph', name: 'Portrait' },
      ],
    })
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'cloud-graph', name: 'Portrait' },
      { id: 'cloud-app', name: 'Portrait.app' },
    ])
    workflows.openWorkflows.reverse()
    expect(
      resolver.openTabsSnapshot()?.open_tabs?.map((tab) => tab.workflow_id),
    ).toEqual(['cloud-graph', 'cloud-app'])
    workflows.openWorkflows = []
    expect(resolver.openTabsSnapshot()).toBeUndefined()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'cloud-graph', name: 'Portrait' },
      { id: 'cloud-app', name: 'Portrait.app' },
    ])
  })

  it('deduplicates reference candidates without changing the editor snapshot', async () => {
    const { resolver } = setup(
      [
        workflow('workflows/old.json', 'Old'),
        workflow('workflows/new.json', 'New'),
      ],
      [{ id: 'cloud-renamed', name: 'New' }],
    )
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('cloud-renamed', 'workflows/old.json')
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'cloud-renamed', name: 'Old' },
    ])
    expect(resolver.openTabsSnapshot()?.open_tabs).toHaveLength(2)
  })

  it('puts open workflows before the saved catalog and deduplicates by Cloud ID', async () => {
    const { resolver } = setup(
      [
        workflow('workflows/z.json', 'Z'),
        workflow('workflows/draft.json', 'Draft', { isTemporary: true }),
      ],
      [
        { id: 'a', name: 'A' },
        { id: 'z', name: 'Z' },
        { id: 'a', name: 'A' },
      ],
    )
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { tabPath: 'workflows/draft.json', name: 'Draft' },
      { id: 'z', name: 'Z' },
      { id: 'a', name: 'A' },
    ])
    expect(resolver.openTabsSnapshot()).toEqual({
      open_tabs: [{ workflow_id: 'z', name: 'Z' }],
    })
  })

  it('chooses a save name against local and Cloud collisions with app suffixes', async () => {
    const scratch = workflow('scratch/Draft.app.json', 'Draft', {
      isTemporary: true,
      initialMode: 'app',
    })
    const { resolver } = setup(
      [scratch],
      [{ id: 'cloud-draft', name: 'Draft.app' }],
      [
        workflow('workflows/Draft (2).app.json', 'Draft (2)', {
          suffix: 'app.json',
        }),
        workflow('workflows/Draft (3).json', 'Draft (3)'),
      ],
    )
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.nextSaveFilename(scratch)).toBe('Draft (3)')
  })

  it.for(['success', 'failure'])(
    'ignores a superseded refresh outcome: %s',
    async (outcome) => {
      const { resolver, listCloudWorkflows } = setup([
        workflow('workflows/current.json', 'Current'),
      ])
      let resolveFirst: (listed: CloudWorkflowListing) => void = () => {}
      let rejectFirst: (error: Error) => void = () => {}
      listCloudWorkflows.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          resolveFirst = resolve
          rejectFirst = reject
        }),
      )
      listCloudWorkflows.mockResolvedValueOnce(
        listing([{ id: 'latest', name: 'Current' }]),
      )
      const first = resolver.refreshCloudWorkflowIds()
      expect(await resolver.refreshCloudWorkflowIds()).toBe(true)
      if (outcome === 'success')
        resolveFirst(listing([{ id: 'stale', name: 'Current' }]))
      else rejectFirst(new Error('Stale failure'))
      expect(await first).toBe(true)
      expect(resolver.availableWorkflowReferences.value).toEqual([
        { id: 'latest', name: 'Current' },
      ])
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it('returns the newer refresh listing outcome to a superseded refreshCloudWorkflowListing caller', async () => {
    const { resolver, listCloudWorkflows } = setup([
      workflow('workflows/current.json', 'Current'),
    ])
    let resolveFirst: (listed: CloudWorkflowListing) => void = () => {}
    listCloudWorkflows.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve
      }),
    )
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'latest', name: 'Current' }], true),
    )

    const first = resolver.refreshCloudWorkflowListing()
    const second = resolver.refreshCloudWorkflowListing()
    expect(await second).toBe('complete')
    resolveFirst(listing([{ id: 'stale', name: 'Current' }], false))
    expect(await first).toBe('complete')
  })

  it('aborts the page walk of a refresh a newer refresh supersedes', async () => {
    const { resolver, listCloudWorkflows } = setup([
      workflow('workflows/current.json', 'Current'),
    ])
    const signals: (AbortSignal | undefined)[] = []
    listCloudWorkflows.mockImplementation(async (options) => {
      signals.push(options?.signal)
      return listing([{ id: 'latest', name: 'Current' }], true)
    })

    const first = resolver.refreshCloudWorkflowListing()
    const second = resolver.refreshCloudWorkflowListing()
    await Promise.all([first, second])

    expect(signals.map((signal) => signal?.aborted)).toEqual([true, false])
  })

  describe('looking up the send target after a partial walk', () => {
    function nameCalls(
      listCloudWorkflows: ReturnType<typeof setup>['listCloudWorkflows'],
    ) {
      return listCloudWorkflows.mock.calls.flatMap(([options]) =>
        options?.name === undefined ? [] : [options.name],
      )
    }

    it('targets the only workflow the name lookup finds', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(
          listing([{ id: 'cloud-portrait', name: 'Portrait' }]),
        )

      expect(await resolver.cloudWorkflowListingForSend(portrait)).toBe(
        'incomplete',
      )
      expect(nameCalls(listCloudWorkflows)).toEqual(['Portrait'])
      expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(false)
    })

    it('looks up the own id of a Save As copy that still carries its source chat', async () => {
      localStorage.setItem(
        StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
        JSON.stringify({
          'cloud-portrait': {
            tabPath: 'workflows/Portrait copy.json',
            graphId: null,
            confirmedAt: Date.now(),
            followsSaveAs: true,
          },
        }),
      )
      const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
      const { resolver, listCloudWorkflows } = setup([copy])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(
          listing([{ id: 'cloud-copy', name: 'Portrait copy' }]),
        )

      expect(await resolver.cloudWorkflowListingForSend(copy)).toBe(
        'incomplete',
      )
      expect(nameCalls(listCloudWorkflows)).toEqual(['Portrait copy'])
      expect(resolver.cloudIdFor(copy)).toBe('cloud-copy')
    })

    it("looks up the original tab's own id while its chat sits on the Save As copy", async () => {
      localStorage.setItem(
        StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
        JSON.stringify({
          'cloud-portrait': {
            tabPath: 'workflows/Portrait copy.json',
            graphId: null,
            confirmedAt: Date.now(),
            followsSaveAs: true,
          },
        }),
      )
      const original = workflow('workflows/Portrait.json', 'Portrait')
      const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
      const { resolver, listCloudWorkflows } = setup([original, copy])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(
          listing([{ id: 'cloud-portrait', name: 'Portrait' }]),
        )

      expect(await resolver.cloudWorkflowListingForSend(original)).toBe(
        'incomplete',
      )
      expect(nameCalls(listCloudWorkflows)).toEqual(['Portrait'])
      expect(resolver.ownCloudIdFor(original)).toBe('cloud-portrait')
      expect(resolver.cloudIdAmbiguous(original)).toBe(false)
    })

    it('does not look up a name after a complete walk', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])

      expect(await resolver.cloudWorkflowListingForSend(portrait)).toBe(
        'complete',
      )
      expect(nameCalls(listCloudWorkflows)).toEqual([])
    })

    it('keeps an id-less send when no listing is available', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows.mockRejectedValueOnce(new Error('first page failed'))

      expect(await resolver.cloudWorkflowListingForSend(portrait)).toBe(
        'failed',
      )
      expect(nameCalls(listCloudWorkflows)).toEqual([])
      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(false)
    })

    it.for([
      [
        'two same-named workflows',
        listing([
          { id: 'cloud-a', name: 'Portrait' },
          { id: 'cloud-b', name: 'Portrait' },
        ]),
      ],
      [
        'an incomplete lookup',
        listing([{ id: 'cloud-portrait', name: 'Portrait' }], false),
      ],
      ['no match', listing([{ id: 'cloud-other', name: 'Portrait copy' }])],
    ] as const)('refuses the send after %s', async ([, found]) => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(found)

      await resolver.cloudWorkflowListingForSend(portrait)

      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
    })

    it('refuses the send when the name lookup fails', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockRejectedValueOnce(new Error('lookup failed'))

      await resolver.cloudWorkflowListingForSend(portrait)

      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
    })

    it('does not look up a tab that already has an id', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, bindings, listCloudWorkflows } = setup([portrait])
      bindings.bind('cloud-bound', portrait.path)
      listCloudWorkflows.mockResolvedValueOnce(listing([], false))

      await resolver.cloudWorkflowListingForSend(portrait)

      expect(nameCalls(listCloudWorkflows)).toEqual([])
      expect(resolver.cloudIdFor(portrait)).toBe('cloud-bound')
    })

    it('targets nothing when the tab is renamed during the lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, workflows, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockImplementationOnce(async () => {
          workflows.openWorkflows[0].filename = 'Landscape'
          return listing([{ id: 'cloud-portrait', name: 'Portrait' }])
        })

      await resolver.cloudWorkflowListingForSend(portrait)

      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
    })

    it('does not give the found id to the tab the user switches to', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const landscape = workflow('workflows/landscape.json', 'Landscape')
      const { resolver, listCloudWorkflows } = setup([portrait, landscape])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(
          listing([{ id: 'cloud-portrait', name: 'Portrait' }]),
        )

      await resolver.cloudWorkflowListingForSend(portrait)

      expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')
      expect(resolver.cloudIdFor(landscape)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(landscape)).toBe(true)
    })

    it('targets nothing when a newer listing publishes during the lookup', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockImplementationOnce(async () => {
          listCloudWorkflows.mockResolvedValueOnce(
            listing([{ id: 'cloud-portrait', name: 'Landscape' }], false),
          )
          await resolver.refreshCloudWorkflowListing()
          return listing([{ id: 'cloud-portrait', name: 'Portrait' }])
        })

      await resolver.cloudWorkflowListingForSend(portrait)

      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
    })

    it('removes the old name when a lookup confirms the same id under a new name', async () => {
      const landscape = workflow('workflows/landscape.json', 'Landscape')
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const other = workflow('workflows/other.json', 'Other')
      const { resolver, listCloudWorkflows } = setup(
        [landscape, portrait, other],
        [
          { id: 'x', name: 'Landscape' },
          { id: 'z', name: 'Portrait' },
          { id: 'y', name: 'Other' },
        ],
      )
      await resolver.refreshCloudWorkflowListing()
      listCloudWorkflows
        .mockResolvedValueOnce(listing([{ id: 'z', name: 'Moved' }], false))
        .mockResolvedValueOnce(listing([{ id: 'x', name: 'Portrait' }]))
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(listing([]))

      await resolver.cloudWorkflowListingForSend(portrait)
      expect(resolver.cloudIdFor(portrait)).toBe('x')
      expect(resolver.cloudIdFor(landscape)).toBeUndefined()
      expect(resolver.cloudIdFor(other)).toBe('y')

      await resolver.cloudWorkflowListingForSend(landscape)
      expect(nameCalls(listCloudWorkflows)).toEqual(['Portrait', 'Landscape'])
      expect(resolver.cloudIdFor(landscape)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(landscape)).toBe(true)
    })

    it('rechecks the found id after a second consecutive partial walk', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(
          listing([{ id: 'cloud-portrait', name: 'Portrait' }]),
        )
        .mockResolvedValueOnce(listing([{ id: 'cloud-a', name: 'A' }], false))
        .mockResolvedValueOnce(listing([{ id: 'cloud-b', name: 'B' }], false))
        .mockResolvedValueOnce(listing([]))
      await resolver.cloudWorkflowListingForSend(portrait)

      await resolver.cloudWorkflowListingForSend(portrait)
      expect(nameCalls(listCloudWorkflows)).toEqual(['Portrait'])
      expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')

      await resolver.cloudWorkflowListingForSend(portrait)
      expect(nameCalls(listCloudWorkflows)).toEqual(['Portrait', 'Portrait'])
      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    })

    it('looks up again, and refuses, after a partial walk shows the found id renamed', async () => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, listCloudWorkflows } = setup([portrait])
      listCloudWorkflows
        .mockResolvedValueOnce(listing([], false))
        .mockResolvedValueOnce(
          listing([{ id: 'cloud-portrait', name: 'Portrait' }]),
        )
        .mockResolvedValueOnce(
          listing([{ id: 'cloud-portrait', name: 'Landscape' }], false),
        )
        .mockResolvedValueOnce(listing([]))
      await resolver.cloudWorkflowListingForSend(portrait)

      await resolver.cloudWorkflowListingForSend(portrait)

      expect(nameCalls(listCloudWorkflows)).toEqual(['Portrait', 'Portrait'])
      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)
    })
  })

  describe('listing for a send', () => {
    function holdNextWalk(
      listCloudWorkflows: ReturnType<typeof setup>['listCloudWorkflows'],
    ) {
      const walk: {
        signal?: AbortSignal
        resolve: (listed: CloudWorkflowListing) => void
        reject: (error: Error) => void
      } = { resolve: () => {}, reject: () => {} }
      listCloudWorkflows.mockImplementationOnce(
        (options) =>
          new Promise<CloudWorkflowListing>((resolve, reject) => {
            Object.assign(walk, { signal: options?.signal, resolve, reject })
          }),
      )
      return walk
    }

    it('waits for the walk already in flight instead of restarting it', async () => {
      const { resolver, listCloudWorkflows, workflows } = setup([
        workflow('workflows/current.json', 'Current'),
      ])
      const walk = holdNextWalk(listCloudWorkflows)
      const earlier = resolver.refreshCloudWorkflowListing()

      const forSend = resolver.cloudWorkflowListingForSend()
      walk.resolve(listing([{ id: 'walked', name: 'Current' }]))

      expect(await forSend).toBe('complete')
      expect(await earlier).toBe('complete')
      expect(walk.signal?.aborted).toBe(false)
      expect(listCloudWorkflows).toHaveBeenCalledTimes(1)
      expect(resolver.cloudIdFor(workflows.openWorkflows[0])).toBe('walked')
    })

    it.for(['saved', 'refused', 'stalled'])(
      'restarts right away when the walk is already %s at send time',
      async (state) => {
        vi.useFakeTimers()
        onTestFinished(() => void vi.useRealTimers())
        const { resolver, listCloudWorkflows, workflows } = setup([
          workflow('workflows/current.json', 'Current'),
        ])
        const walk = holdNextWalk(listCloudWorkflows)
        void resolver.refreshCloudWorkflowListing()
        if (state === 'saved') {
          const later = workflow('workflows/later.json', 'Later')
          workflows.openWorkflows.push(later)
          workflows.workflows.push(later)
        } else if (state === 'refused')
          resolver.forgetCloudWorkflowId('refused')
        else vi.advanceTimersByTime(15_000)

        void resolver.cloudWorkflowListingForSend()

        expect(walk.signal?.aborted).toBe(true)
        expect(listCloudWorkflows).toHaveBeenCalledTimes(2)
      },
    )

    it('lists again when a refusal lands on a walk that replaced the awaited one', async () => {
      const { resolver, listCloudWorkflows } = setup([
        workflow('workflows/current.json', 'Current'),
      ])
      const first = holdNextWalk(listCloudWorkflows)
      void resolver.refreshCloudWorkflowListing()
      const forSend = resolver.cloudWorkflowListingForSend()
      const second = holdNextWalk(listCloudWorkflows)
      void resolver.refreshCloudWorkflowListing()
      resolver.forgetCloudWorkflowId('refused')

      second.resolve(listing([{ id: 'refused', name: 'Current' }]))
      first.resolve(listing([]))

      expect(await forSend).toBe('complete')
      expect(listCloudWorkflows).toHaveBeenCalledTimes(3)
    })

    it('lists again when two tabs traded paths during the wait', async () => {
      const first = workflow('workflows/a.json', 'a')
      const second = workflow('workflows/b.json', 'b')
      const { resolver, listCloudWorkflows, workflows } = setup([first, second])
      const walk = holdNextWalk(listCloudWorkflows)
      void resolver.refreshCloudWorkflowListing()
      const forSend = resolver.cloudWorkflowListingForSend()
      const [a, b] = workflows.openWorkflows
      Object.assign(a, { path: 'workflows/b.json', filename: 'b' })
      Object.assign(b, { path: 'workflows/a.json', filename: 'a' })

      walk.resolve(listing([]))
      await forSend

      expect(listCloudWorkflows).toHaveBeenCalledTimes(2)
    })

    it('joins a walk another caller started instead of aborting it', async () => {
      const { resolver, listCloudWorkflows } = setup([
        workflow('workflows/current.json', 'Current'),
      ])
      const failing = holdNextWalk(listCloudWorkflows)
      void resolver.refreshCloudWorkflowListing()
      const sends = [
        resolver.cloudWorkflowListingForSend(),
        resolver.cloudWorkflowListingForSend(),
      ]

      failing.reject(new Error('Walk failed'))

      expect(await Promise.all(sends)).toEqual(['complete', 'complete'])
      expect(listCloudWorkflows).toHaveBeenCalledTimes(2)
    })

    it('lists again when an id is refused during a shared retry', async () => {
      const { resolver, listCloudWorkflows } = setup([
        workflow('workflows/current.json', 'Current'),
      ])
      const failing = holdNextWalk(listCloudWorkflows)
      void resolver.refreshCloudWorkflowListing()
      const retry = holdNextWalk(listCloudWorkflows)
      const sends = [
        resolver.cloudWorkflowListingForSend(),
        resolver.cloudWorkflowListingForSend(),
      ]
      failing.reject(new Error('Walk failed'))
      await vi.waitFor(() =>
        expect(listCloudWorkflows).toHaveBeenCalledTimes(2),
      )

      resolver.forgetCloudWorkflowId('refused')
      retry.resolve(listing([{ id: 'refused', name: 'Current' }]))
      await Promise.all(sends)

      expect(listCloudWorkflows).toHaveBeenCalledTimes(3)
    })

    it('lists again once the earlier walk has finished', async () => {
      const { resolver, listCloudWorkflows } = setup([
        workflow('workflows/current.json', 'Current'),
      ])
      await resolver.refreshCloudWorkflowListing()

      await resolver.cloudWorkflowListingForSend()

      expect(listCloudWorkflows).toHaveBeenCalledTimes(2)
    })

    it.for(['before', 'during'])(
      'lists again when a tab was saved %s the wait',
      async (when) => {
        const { resolver, listCloudWorkflows, workflows } = setup(
          [workflow('workflows/current.json', 'Current')],
          [{ id: 'saved', name: 'Later' }],
        )
        const walk = holdNextWalk(listCloudWorkflows)
        void resolver.refreshCloudWorkflowListing()
        const later = workflow('workflows/later.json', 'Later')
        function save() {
          workflows.openWorkflows.push(later)
          workflows.workflows.push(later)
        }
        if (when === 'before') save()

        const forSend = resolver.cloudWorkflowListingForSend()
        if (when === 'during') save()
        walk.resolve(listing([]))

        expect(await forSend).toBe('complete')
        expect(resolver.cloudIdFor(later)).toBe('saved')
      },
    )

    it.for(['before', 'during'])(
      'lists again when the server refused an id %s the wait',
      async (when) => {
        const { resolver, listCloudWorkflows } = setup([
          workflow('workflows/current.json', 'Current'),
        ])
        const walk = holdNextWalk(listCloudWorkflows)
        void resolver.refreshCloudWorkflowListing()
        if (when === 'before') resolver.forgetCloudWorkflowId('refused')

        const forSend = resolver.cloudWorkflowListingForSend()
        if (when === 'during') resolver.forgetCloudWorkflowId('refused')
        walk.resolve(listing([{ id: 'refused', name: 'Current' }]))

        expect(await forSend).toBe('complete')
        expect(listCloudWorkflows).toHaveBeenCalledTimes(2)
      },
    )

    it.for(['fails', 'stops early'])(
      'lists again when the walk it waited for %s',
      async (ending) => {
        const { resolver, listCloudWorkflows } = setup([
          workflow('workflows/current.json', 'Current'),
        ])
        const walk = holdNextWalk(listCloudWorkflows)
        void resolver.refreshCloudWorkflowListing()

        const forSend = resolver.cloudWorkflowListingForSend()
        if (ending === 'fails') walk.reject(new Error('Walk failed'))
        else walk.resolve(listing([], false))

        expect(await forSend).toBe('complete')
        expect(listCloudWorkflows).toHaveBeenCalledTimes(2)
      },
    )
  })

  it('stops an in-flight page walk when its scope is disposed, keeping known identities', async () => {
    const scope = effectScope()
    const { resolver, listCloudWorkflows } = scope.run(() =>
      setup(
        [workflow('workflows/current.json', 'Current')],
        [{ id: 'known', name: 'Current' }],
      ),
    )!
    expect(await resolver.refreshCloudWorkflowListing()).toBe('complete')
    let signal: AbortSignal | undefined
    let finishPage!: () => void
    listCloudWorkflows.mockImplementationOnce(
      (options) =>
        new Promise<CloudWorkflowListing>((resolve, reject) => {
          signal = options?.signal
          finishPage = () =>
            signal?.aborted
              ? reject(signal.reason)
              : resolve(listing([{ id: 'late', name: 'Current' }]))
        }),
    )
    const inFlight = resolver.refreshCloudWorkflowListing()
    scope.stop()
    expect(signal?.aborted).toBe(true)
    finishPage()

    expect(await inFlight).toBe('incomplete')
    expect(reportError).not.toHaveBeenCalled()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'known', name: 'Current' },
    ])
    expect(await resolver.refreshCloudWorkflowListing()).toBe('incomplete')
    expect(listCloudWorkflows).toHaveBeenCalledTimes(2)
  })

  it('settles a superseded refresh that is still waiting when its scope is disposed', async () => {
    const scope = effectScope()
    const { resolver, listCloudWorkflows } = scope.run(() =>
      setup([workflow('workflows/current.json', 'Current')]),
    )!
    const pending: ((value: CloudWorkflowListing) => void)[] = []
    listCloudWorkflows.mockImplementation(
      () => new Promise((resolve) => pending.push(resolve)),
    )
    const first = resolver.refreshCloudWorkflowListing()
    const second = resolver.refreshCloudWorkflowListing()
    pending[0](listing([{ id: 'stale', name: 'Current' }]))
    await Promise.resolve()
    scope.stop()
    pending[1](listing([{ id: 'latest', name: 'Current' }]))

    expect(await Promise.all([first, second])).toEqual([
      'incomplete',
      'incomplete',
    ])
    expect(resolver.availableWorkflowReferences.value).toEqual([])
  })

  it('lists again from a fresh resolver after the panel reopens', async () => {
    const closed = effectScope()
    const first = closed.run(() =>
      setup([workflow('workflows/current.json', 'Current')]),
    )!
    first.listCloudWorkflows.mockImplementationOnce(
      () => new Promise<CloudWorkflowListing>(() => {}),
    )
    void first.resolver.refreshCloudWorkflowListing()
    closed.stop()

    const reopened = effectScope()
    const second = reopened.run(() =>
      setup(
        [workflow('workflows/current.json', 'Current')],
        [{ id: 'reopened', name: 'Current' }],
      ),
    )!
    expect(await second.resolver.refreshCloudWorkflowListing()).toBe('complete')
    expect(
      second.resolver.cloudIdFor(workflow('workflows/current.json', 'Current')),
    ).toBe('reopened')
    expect(first.listCloudWorkflows).toHaveBeenCalledTimes(1)
    reopened.stop()
  })

  it('reports a rate-limited listing to Datadog only', async () => {
    const { resolver, listCloudWorkflows } = setup([
      workflow('workflows/current.json', 'Current'),
    ])
    const error = new AgentApiError(
      '',
      429,
      {},
      undefined,
      'list_cloud_workflows',
    )
    listCloudWorkflows.mockRejectedValueOnce(error)

    expect(await resolver.refreshCloudWorkflowIds()).toBe(false)
    expect(reportError).toHaveBeenCalledWith(error, {
      surface: 'agent',
      errorType: 'agent_cloud_workflow_ids_refresh_failed',
      sentryMode: 'never',
    })
  })

  it('preserves known identities on refresh failure and recovers on retry', async () => {
    const { resolver, listCloudWorkflows } = setup(
      [workflow('workflows/current.json', 'Current')],
      [{ id: 'known', name: 'Current' }],
    )
    await resolver.refreshCloudWorkflowIds()
    const error = new Error('Unavailable')
    listCloudWorkflows.mockRejectedValueOnce(error)
    expect(await resolver.refreshCloudWorkflowIds()).toBe(false)
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'known', name: 'Current' },
    ])
    expect(reportError).toHaveBeenCalledWith(error, {
      surface: 'agent',
      errorType: 'agent_cloud_workflow_ids_refresh_failed',
    })
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'updated', name: 'Current' }]),
    )
    expect(await resolver.refreshCloudWorkflowIds()).toBe(true)
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'updated', name: 'Current' },
    ])
  })

  // cloudIdFor reads the name-derived index ahead of the binding store, so
  // releasing the binding alone still leaves a refused id resolvable here -
  // and refreshCloudWorkflowIds cannot be relied on to drop it, since it
  // swallows its errors and the caller races it against a timeout.
  it('stops resolving a refused cloud id once it is forgotten', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const { resolver, bindings } = setup(
      [portrait],
      [
        { id: 'cloud-portrait', name: 'Portrait' },
        { id: 'cloud-other', name: 'Other' },
      ],
    )
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')

    bindings.unbindWorkflow('cloud-portrait')
    expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')

    resolver.forgetCloudWorkflowId('cloud-portrait')

    expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    expect(resolver.openTabsSnapshot()).toBeUndefined()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'cloud-other', name: 'Other' },
    ])
  })

  it('keeps a chat on the copy Save As made, under both cloud ids, until a send rebinds it', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver, workflows } = setup(
      [copy],
      [
        { id: 'cloud-portrait', name: 'Portrait' },
        { id: 'cloud-copy', name: 'Portrait copy' },
      ],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.cloudIdFor(copy)).toBe('cloud-copy')
    expect(resolver.nonStaleBoundCloudIdFor(copy)).toBe('cloud-portrait')
    expect(resolver.chatWorkflowFor('cloud-portrait')).toBe(
      workflows.openWorkflows[0],
    )
    expect(resolver.boundOrOpenWorkflowFor('cloud-portrait')).toBeNull()
    expect(resolver.boundOrOpenWorkflowFor('cloud-copy')).toBe(
      workflows.openWorkflows[0],
    )
  })

  it('resolves the source cloud id to the original tab for live edits and jobs while its chat sits on the Save As copy', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [original, copy],
      [
        { id: 'cloud-portrait', name: 'Portrait' },
        { id: 'cloud-copy', name: 'Portrait copy' },
      ],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.boundOrOpenWorkflowFor('cloud-portrait')?.path).toBe(
      original.path,
    )
    expect(resolver.chatWorkflowFor('cloud-portrait')?.path).toBe(copy.path)
  })

  it('refuses to send a Save As copy under its source id while its own id is unknown', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.cloudIdFor(copy)).toBe('cloud-portrait')
    expect(resolver.ownCloudIdFor(copy)).toBeUndefined()
    expect(resolver.cloudIdAmbiguous(copy)).toBe(true)
  })

  it('keeps the original tab sending under its own id while its chat sits on the Save As copy', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [original, copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.ownCloudIdFor(original)).toBe('cloud-portrait')
    expect(resolver.cloudIdAmbiguous(original)).toBe(false)
    expect(resolver.ownCloudIdFor(copy)).toBeUndefined()
    expect(resolver.cloudIdAmbiguous(copy)).toBe(true)
  })

  it('leaves a Save As copy out of open tabs while it only carries its source id', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [original, copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.openTabsSnapshot()).toEqual({
      open_tabs: [{ workflow_id: 'cloud-portrait', name: 'Portrait' }],
    })
  })

  it('offers the source as a reference under its own name, not the copy, while a Save As copy only carries its id', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
      [original],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.availableWorkflowReferences.value).toEqual([
      { tabPath: copy.path, saved: true, name: 'Portrait copy' },
      { id: 'cloud-portrait', name: 'Portrait' },
    ])
  })

  it('rejects the inherited id for a same-name copy in another folder', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/sub/Portrait.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/sub/Portrait.json', 'Portrait')
    const { resolver } = setup(
      [copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
      [original],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.ownCloudIdFor(copy)).toBeUndefined()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      {
        tabPath: copy.path,
        saved: true,
        name: 'Portrait',
        location: 'sub',
      },
      { id: 'cloud-portrait', name: 'Portrait' },
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063785709
  it('lists a Save As copy once when an incomplete listing already holds it', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver, listCloudWorkflows } = setup([copy], [], [original])
    listCloudWorkflows.mockResolvedValueOnce(
      listing(
        [
          { id: 'cloud-portrait', name: 'Portrait' },
          { id: 'cloud-portrait-copy', name: 'Portrait copy' },
        ],
        false,
      ),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('incomplete')

    expect(resolver.ownCloudIdFor(copy)).toBeUndefined()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { tabPath: copy.path, saved: true, name: 'Portrait copy' },
      { id: 'cloud-portrait', name: 'Portrait' },
    ])
  })

  it('shows no folder for a same-name Save As copy at the root', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/sub/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait.json', 'Portrait')
    const { resolver } = setup(
      [copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
      [original],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.availableWorkflowReferences.value).toEqual([
      { tabPath: copy.path, saved: true, name: 'Portrait' },
      { id: 'cloud-portrait', name: 'Portrait' },
    ])
  })

  it('opens the closed original, not the Save As copy, for a reference to the source id', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [copy],
      [
        { id: 'cloud-portrait', name: 'Portrait' },
        { id: 'cloud-copy', name: 'Portrait copy' },
      ],
      [original],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.storedDocumentWorkflowFor('cloud-portrait')?.path).toBe(
      original.path,
    )
    expect(resolver.storedWorkflowFor('cloud-portrait')?.path).toBe(copy.path)
  })

  it('does not treat a Save As copy as the open tab for its source id while its own id is unknown', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
      [original],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.openWorkflowFor('cloud-portrait')).toBeNull()
    expect(resolver.storedDocumentWorkflowFor('cloud-portrait')?.path).toBe(
      original.path,
    )
    expect(resolver.chatWorkflowFor('cloud-portrait')?.path).toBe(copy.path)
  })

  it('does not report the source id as the persisted id of a Save As copy that only carries it', async () => {
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'cloud-portrait': {
          tabPath: 'workflows/Portrait copy.json',
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const original = workflow('workflows/Portrait.json', 'Portrait')
    const copy = workflow('workflows/Portrait copy.json', 'Portrait copy')
    const { resolver } = setup(
      [copy],
      [{ id: 'cloud-portrait', name: 'Portrait' }],
      [original],
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.persistedCloudIdFor(copy)).toBeUndefined()
    expect(resolver.persistedCloudIdFor(original)).toBe('cloud-portrait')
  })

  it('rejects a stale binding that points a cloud id at a differently named saved tab', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const { resolver, bindings, workflows } = setup(
      [portrait],
      [
        { id: 'cloud-zimage', name: 'image_z_image_turbo' },
        { id: 'cloud-portrait', name: 'Portrait' },
      ],
    )
    bindings.bind('cloud-zimage', 'workflows/portrait.json')
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')
    expect(resolver.boundOrOpenWorkflowFor('cloud-zimage')).toBeNull()
    expect(resolver.storedWorkflowFor('cloud-zimage')).toBeNull()
    expect(resolver.openWorkflowFor('cloud-zimage')).toBeNull()
    expect(resolver.boundOrOpenWorkflowFor('cloud-portrait')).toBe(
      workflows.openWorkflows[0],
    )
    expect(bindings.tabPathFor('cloud-zimage')).toBeUndefined()
    expect(resolver.availableWorkflowReferences.value).toEqual([
      { id: 'cloud-portrait', name: 'Portrait' },
      { id: 'cloud-zimage', name: 'image_z_image_turbo' },
    ])
  })

  it.for([
    'boundOrOpenWorkflowFor',
    'storedWorkflowFor',
    'cachedOpenWorkflowFor',
  ] as const)(
    'rejects a stale %s binding when the target name is duplicated in the cloud index',
    async (resolve) => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, bindings } = setup(
        [portrait],
        [
          { id: 'cloud-zimage', name: 'image_z_image_turbo' },
          { id: 'cloud-zimage-copy', name: 'image_z_image_turbo' },
          { id: 'cloud-portrait', name: 'Portrait' },
        ],
      )
      bindings.bind('cloud-zimage', portrait.path)
      await resolver.refreshCloudWorkflowIds()

      expect(resolver.cloudIdFor(portrait)).toBe('cloud-portrait')
      expect(resolver[resolve]('cloud-zimage')).toBeNull()
      expect(bindings.tabPathFor('cloud-zimage')).toBeUndefined()
    },
  )

  it.for([
    'boundOrOpenWorkflowFor',
    'storedWorkflowFor',
    'cachedOpenWorkflowFor',
  ] as const)(
    'rejects a stale %s binding when the bound name is duplicated in the cloud index',
    async (resolve) => {
      const portrait = workflow('workflows/portrait.json', 'Portrait')
      const { resolver, bindings } = setup(
        [portrait],
        [
          { id: 'cloud-zimage', name: 'image_z_image_turbo' },
          { id: 'cloud-portrait', name: 'Portrait' },
          { id: 'cloud-portrait-copy', name: 'Portrait' },
        ],
      )
      bindings.bind('cloud-zimage', portrait.path)
      await resolver.refreshCloudWorkflowIds()

      expect(resolver[resolve]('cloud-zimage')).toBeNull()
      expect(resolver.cloudIdFor(portrait)).toBeUndefined()
      expect(bindings.tabPathFor('cloud-zimage')).toBeUndefined()
    },
  )
})

describe('Cloud listing completeness', () => {
  beforeEach(() => localStorage.clear())

  it('reports nothing complete before the first listing', () => {
    const { resolver } = setup([])
    expect(resolver.cloudListingOmits('cloud-a')).toBe(false)
  })

  it.for([
    { walk: 'reached the last page', complete: true },
    { walk: 'gave up early', complete: false },
  ])('carries that the listing $walk', async ({ complete }) => {
    const { resolver, listCloudWorkflows } = setup([])
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-a', name: 'A' }], complete),
    )

    expect(await resolver.refreshCloudWorkflowIds()).toBe(true)

    expect(resolver.cloudListingOmits('cloud-a')).toBe(false)
    expect(resolver.cloudListingOmits('cloud-b')).toBe(complete)
  })

  it.for([
    { walk: 'reached the last page', complete: true, outcome: 'complete' },
    { walk: 'gave up early', complete: false, outcome: 'incomplete' },
  ])(
    'LK-02 LK-06: reports a listing that $walk as $outcome, while the id refresh still counts it as an answer',
    async ({ complete, outcome }) => {
      const { resolver, listCloudWorkflows } = setup([])
      listCloudWorkflows.mockResolvedValue(
        listing([{ id: 'cloud-a', name: 'A' }], complete),
      )

      expect(await resolver.refreshCloudWorkflowListing()).toBe(outcome)
      expect(await resolver.refreshCloudWorkflowIds()).toBe(true)
    },
  )

  it('LK-04: reports a failed request as failed', async () => {
    const { resolver, listCloudWorkflows } = setup([])
    listCloudWorkflows.mockRejectedValueOnce(new Error('offline'))

    expect(await resolver.refreshCloudWorkflowListing()).toBe('failed')
  })

  it('does not leave a truncated verdict standing after a complete refresh', async () => {
    const { resolver, listCloudWorkflows } = setup([])
    listCloudWorkflows.mockResolvedValueOnce(listing([], false))
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.cloudListingOmits('cloud-a')).toBe(false)

    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-a', name: 'A' }]),
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.cloudListingOmits('cloud-b')).toBe(true)
  })

  it('keeps the last completeness verdict when a refresh fails', async () => {
    const { resolver, listCloudWorkflows } = setup([])
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.cloudListingOmits('cloud-a')).toBe(true)

    listCloudWorkflows.mockRejectedValueOnce(new Error('offline'))
    expect(await resolver.refreshCloudWorkflowIds()).toBe(false)

    expect(resolver.cloudListingOmits('cloud-a')).toBe(true)
  })

  it('requires a complete listing before accepting a name match in authoritativeCloudIdFor while preserving verified bindings', async () => {
    const portrait = workflow('workflows/portrait.json', 'Portrait')
    const bound = workflow('workflows/bound.json', 'Bound')
    const { resolver, bindings, listCloudWorkflows } = setup([portrait, bound])
    bindings.bind('cloud-bound', bound.path)
    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-portrait-other', name: 'Portrait' }], false),
    )

    expect(await resolver.refreshCloudWorkflowListing()).toBe('incomplete')
    expect(resolver.authoritativeCloudIdFor(portrait)).toBeUndefined()
    expect(resolver.authoritativeCloudIdFor(bound)).toBe('cloud-bound')

    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'cloud-portrait', name: 'Portrait' }], true),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('complete')
    expect(resolver.authoritativeCloudIdFor(portrait)).toBe('cloud-portrait')
  })
})

describe('Cloud workflow lifecycle', () => {
  beforeEach(() => localStorage.clear())

  it('reads a served row as live whatever its version', async () => {
    const { resolver, getCloudWorkflow } = setup([])
    getCloudWorkflow.mockResolvedValueOnce({
      ...cloudRow('cloud-a'),
      latest_version: 3,
    })

    expect(await resolver.cloudWorkflowLifecycle('cloud-a')).toBe('live')

    expect(reportError).not.toHaveBeenCalled()
  })

  it('reads a live unpromoted draft as live, not as absent from the list', async () => {
    const { resolver } = setup([])
    expect(await resolver.cloudWorkflowLifecycle('cloud-draft')).toBe('live')
  })

  it('reads a 404 as gone without reporting it as an error', async () => {
    const { resolver, getCloudWorkflow } = setup([])
    getCloudWorkflow.mockRejectedValueOnce(
      new AgentApiError('workflow not found', 404, undefined),
    )

    expect(await resolver.cloudWorkflowLifecycle('cloud-gone')).toBe('gone')

    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([403, 500])(
    'leaves a %s inconclusive rather than calling the workflow gone',
    async (status) => {
      const { resolver, getCloudWorkflow } = setup([])
      const error = new AgentApiError('refused', status, undefined)
      getCloudWorkflow.mockRejectedValueOnce(error)

      expect(await resolver.cloudWorkflowLifecycle('cloud-a')).toBe('unknown')

      expect(reportError).toHaveBeenCalledWith(error, {
        surface: 'agent',
        errorType: 'failure_reading_agent_cloud_workflow',
      })
    },
  )

  it('leaves an unreachable server inconclusive', async () => {
    const { resolver, getCloudWorkflow } = setup([])
    getCloudWorkflow.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    expect(await resolver.cloudWorkflowLifecycle('cloud-a')).toBe('unknown')
  })
})

describe('Server copy of a workflow', () => {
  beforeEach(() => localStorage.clear())

  const draft = { nodes: [], links: [], version: 0.4 }
  const saved = { nodes: [{ id: 1 }], links: [], version: 0.4 }

  it('prefers the agent draft over the newest saved version', async () => {
    const { resolver, getWorkflowDraft, getWorkflowContent } = setup([])
    getWorkflowDraft.mockResolvedValueOnce(draft)

    expect(
      await resolver.serverWorkflowContent({
        ...cloudRow('cloud-a'),
        latest_version: 2,
      }),
    ).toEqual({ outcome: 'found', content: draft })

    expect(getWorkflowContent).not.toHaveBeenCalled()
  })

  it('falls back to the newest saved version, quietly, when the agent has no draft', async () => {
    const { resolver, getWorkflowContent } = setup([])
    getWorkflowContent.mockResolvedValueOnce(saved)

    expect(
      await resolver.serverWorkflowContent({
        ...cloudRow('cloud-a'),
        latest_version: 2,
      }),
    ).toEqual({ outcome: 'found', content: saved })

    expect(reportError).not.toHaveBeenCalled()
  })

  it('has nothing for a version-less workflow with no draft, without asking for a version', async () => {
    const { resolver, getWorkflowContent } = setup([])

    expect(await resolver.serverWorkflowContent(cloudRow('cloud-a'))).toEqual({
      outcome: 'none',
    })

    expect(getWorkflowContent).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports a failed draft read and still tries the saved version', async () => {
    const { resolver, getWorkflowDraft, getWorkflowContent } = setup([])
    const error = new AgentApiError('upstream failed', 502, undefined)
    getWorkflowDraft.mockRejectedValueOnce(error)
    getWorkflowContent.mockResolvedValueOnce(saved)

    expect(
      await resolver.serverWorkflowContent({
        ...cloudRow('cloud-a'),
        latest_version: 1,
      }),
    ).toEqual({ outcome: 'found', content: saved })

    expect(reportError).toHaveBeenCalledWith(error, {
      surface: 'agent',
      errorType: 'failure_reading_agent_workflow_draft',
    })
  })

  it('keeps a failed draft read of a version-less workflow distinct from no content', async () => {
    const { resolver, getWorkflowDraft } = setup([])
    const error = new AgentApiError('upstream failed', 502, undefined)
    getWorkflowDraft.mockRejectedValueOnce(error)

    expect(await resolver.serverWorkflowContent(cloudRow('cloud-a'))).toEqual({
      outcome: 'failed',
      cause: error,
    })
  })

  it('reports a failed saved-version read as a failure, not as no content', async () => {
    const { resolver, getWorkflowContent } = setup([])
    const error = new AgentApiError('upstream failed', 500, undefined)
    getWorkflowContent.mockRejectedValueOnce(error)

    expect(
      await resolver.serverWorkflowContent({
        ...cloudRow('cloud-a'),
        latest_version: 1,
      }),
    ).toEqual({ outcome: 'failed', cause: error })

    expect(reportError).toHaveBeenCalledWith(error, {
      surface: 'agent',
      errorType: 'failure_reading_agent_workflow_content',
    })
  })

  it('keeps an ambiguous cloud name unresolved after forgetting one duplicate until a newer listing resolves it', async () => {
    const portrait = workflow('workflows/Portrait.json', 'Portrait')
    const { resolver, bindings, listCloudWorkflows } = setup(
      [portrait],
      [
        { id: 'wf-portrait-1', name: 'Portrait' },
        { id: 'wf-portrait-2', name: 'Portrait' },
      ],
    )

    expect(await resolver.refreshCloudWorkflowListing()).toBe('complete')
    expect(resolver.authoritativeCloudIdFor(portrait)).toBeUndefined()

    resolver.forgetCloudWorkflowId('wf-portrait-1')
    expect(resolver.authoritativeCloudIdFor(portrait)).toBeUndefined()
    expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)

    bindings.bind('wf-portrait-2', portrait.path)
    expect(resolver.authoritativeCloudIdFor(portrait)).toBe('wf-portrait-2')
    bindings.unbind(portrait.path)

    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'wf-portrait-2', name: 'Portrait' }], false),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('incomplete')
    expect(resolver.authoritativeCloudIdFor(portrait)).toBeUndefined()
    expect(resolver.cloudIdFor(portrait)).toBeUndefined()
    expect(resolver.cloudIdAmbiguous(portrait)).toBe(true)

    listCloudWorkflows.mockResolvedValueOnce(
      listing([{ id: 'wf-portrait-2', name: 'Portrait' }]),
    )
    expect(await resolver.refreshCloudWorkflowListing()).toBe('complete')
    expect(resolver.authoritativeCloudIdFor(portrait)).toBe('wf-portrait-2')
  })
})
