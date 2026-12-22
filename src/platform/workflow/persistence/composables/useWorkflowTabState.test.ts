import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('@/scripts/api'))

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

describe('useWorkflowTabState', () => {
  beforeEach(async () => {
    vi.resetModules()
    const { api } = await import('@/scripts/api')
    api.clientId = 'test-client-id'
    api.initialClientId = 'test-client-id'
  })

  describe('activePath', () => {
    it('returns null when no pointer exists', async () => {
      const { useWorkflowTabState } = await import('./useWorkflowTabState')
      const { getActivePath } = useWorkflowTabState()

      expect(getActivePath()).toBeNull()
    })

    it('saves and retrieves active path', async () => {
      const { useWorkflowTabState } = await import('./useWorkflowTabState')
      const { getActivePath, setActivePath } = useWorkflowTabState()

      setActivePath('workflows/test.json')
      expect(getActivePath()).toBe('workflows/test.json')
    })

    it('ignores pointer from different workspace', async () => {
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-1' }),
      )
      const { useWorkflowTabState } = await import('./useWorkflowTabState')
      const { setActivePath } = useWorkflowTabState()
      setActivePath('workflows/test.json')

      vi.resetModules()
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-2' }),
      )

      const { useWorkflowTabState: useWorkflowTabState2 } =
        await import('./useWorkflowTabState')
      const { getActivePath } = useWorkflowTabState2()

      expect(getActivePath()).toBeNull()
    })
  })

  describe('openPaths', () => {
    it('returns null when no pointer exists', async () => {
      const { useWorkflowTabState } = await import('./useWorkflowTabState')
      const { getOpenPaths } = useWorkflowTabState()

      expect(getOpenPaths()).toBeNull()
    })

    it('saves and retrieves open paths', async () => {
      const { useWorkflowTabState } = await import('./useWorkflowTabState')
      const { getOpenPaths, setOpenPaths } = useWorkflowTabState()

      const paths = ['workflows/a.json', 'workflows/b.json']
      setOpenPaths(paths, 1)

      const result = getOpenPaths()
      expect(result).not.toBeNull()
      expect(result!.paths).toEqual(paths)
      expect(result!.activeIndex).toBe(1)
    })

    it('ignores pointer from different workspace', async () => {
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-1' }),
      )
      const { useWorkflowTabState } = await import('./useWorkflowTabState')
      const { setOpenPaths } = useWorkflowTabState()
      setOpenPaths(['workflows/test.json'], 0)

      vi.resetModules()
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-2' }),
      )

      const { useWorkflowTabState: useWorkflowTabState2 } =
        await import('./useWorkflowTabState')
      const { getOpenPaths } = useWorkflowTabState2()

      expect(getOpenPaths()).toBeNull()
    })

    it('retains paths when staying in same workspace', async () => {
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-1' }),
      )
      const { useWorkflowTabState } = await import('./useWorkflowTabState')
      const { setOpenPaths, getOpenPaths } = useWorkflowTabState()

      setOpenPaths(['workflows/test.json'], 0)

      // Simulate re-reading (same workspace, same clientId)
      const result = getOpenPaths()
      expect(result).not.toBeNull()
      expect(result!.paths).toEqual(['workflows/test.json'])
    })
  })

  it('restores pointers after a browser restart before the websocket assigns a client id', async () => {
    const { useWorkflowTabState } = await import('./useWorkflowTabState')
    const writer = useWorkflowTabState()
    writer.setActivePath('workflows/b.json')
    writer.setOpenPaths(['workflows/a.json', 'workflows/b.json'], 1)

    sessionStorage.clear()
    vi.resetModules()
    const { api } = await import('@/scripts/api')
    api.clientId = undefined
    api.initialClientId = null
    const { useWorkflowTabState: useRestartedTabState } =
      await import('./useWorkflowTabState')
    const reader = useRestartedTabState()

    expect(reader.getActivePath()).toBe('workflows/b.json')
    expect(reader.getOpenPaths()).toEqual({
      paths: ['workflows/a.json', 'workflows/b.json'],
      activeIndex: 1,
    })
  })

  it('restores the previous page load’s tabs when Cloud assigns a new client id', async () => {
    sessionStorage.setItem(
      'Comfy.Workflow.OpenPaths:older-load',
      JSON.stringify({
        workspaceId: 'personal',
        paths: ['workflows/a.json', 'workflows/b.json'],
        activeIndex: 0,
      }),
    )
    sessionStorage.setItem(
      'Comfy.Workflow.OpenPaths:previous-load',
      JSON.stringify({
        workspaceId: 'personal',
        paths: ['workflows/b.json'],
        activeIndex: 0,
      }),
    )
    const { api } = await import('@/scripts/api')
    api.clientId = 'this-load'
    api.initialClientId = 'previous-load'
    const { useWorkflowTabState } = await import('./useWorkflowTabState')

    expect(useWorkflowTabState().getOpenPaths()).toEqual({
      paths: ['workflows/b.json'],
      activeIndex: 0,
    })
  })

  it('uses the legacy workspace key format when no project is selected and restores existing persisted tabs from main', async () => {
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-main' }),
    )
    localStorage.setItem(
      'Comfy.Workflow.LastOpenPaths:ws-main',
      JSON.stringify({
        workspaceId: 'ws-main',
        paths: ['workflows/legacy-a.json', 'workflows/legacy-b.json'],
        activeIndex: 1,
      }),
    )
    localStorage.setItem(
      'Comfy.Workflow.LastActivePath:ws-main',
      JSON.stringify({
        workspaceId: 'ws-main',
        path: 'workflows/legacy-b.json',
      }),
    )
    const { setSelectedProjectId } =
      await import('@/platform/remote/ingest/selectedProject')
    setSelectedProjectId(undefined)
    const { useWorkflowTabState } = await import('./useWorkflowTabState')
    const tabState = useWorkflowTabState()

    expect(tabState.getOpenPaths()).toEqual({
      paths: ['workflows/legacy-a.json', 'workflows/legacy-b.json'],
      activeIndex: 1,
    })
    expect(tabState.getActivePath()).toBe('workflows/legacy-b.json')

    tabState.setOpenPaths(['workflows/legacy-a.json'], 0)
    expect(localStorage.getItem('Comfy.Workflow.LastOpenPaths:ws-main')).toBe(
      JSON.stringify({
        workspaceId: 'ws-main',
        paths: ['workflows/legacy-a.json'],
        activeIndex: 0,
      }),
    )
  })

  it('persists and restores separate tab pointers per project across a reload', async () => {
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' }),
    )
    const { setSelectedProjectId } =
      await import('@/platform/remote/ingest/selectedProject')
    const { useWorkflowTabState } = await import('./useWorkflowTabState')
    const writer = useWorkflowTabState()

    setSelectedProjectId(undefined)
    writer.setOpenPaths(['workflows/default.json'], 0)
    writer.setActivePath('workflows/default.json')

    setSelectedProjectId('proj-studio')
    writer.setOpenPaths(
      ['workflows/studio-1.json', 'workflows/studio-2.json'],
      1,
    )
    writer.setActivePath('workflows/studio-2.json')

    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' }),
    )
    vi.resetModules()
    const { setSelectedProjectId: setProjectAfterReload } =
      await import('@/platform/remote/ingest/selectedProject')
    const { useWorkflowTabState: useTabStateAfterReload } =
      await import('./useWorkflowTabState')
    const reader = useTabStateAfterReload()

    setProjectAfterReload(undefined)
    expect(reader.getOpenPaths()).toEqual({
      paths: ['workflows/default.json'],
      activeIndex: 0,
    })

    setProjectAfterReload('proj-studio')
    expect(reader.getOpenPaths()).toEqual({
      paths: ['workflows/studio-1.json', 'workflows/studio-2.json'],
      activeIndex: 1,
    })
    expect(reader.getActivePath()).toBe('workflows/studio-2.json')
  })
})
