import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDistributionTypes = vi.hoisted(() => ({ isCloud: true }))

vi.mock(import('@/platform/distribution/types'), () => mockDistributionTypes)

describe('storageKeys', () => {
  beforeEach(() => {
    mockDistributionTypes.isCloud = true
    vi.resetModules()
  })

  describe('getAccountStorageScope', () => {
    it('keeps two Cloud accounts on the personal workspace apart', async () => {
      const { getAccountStorageScope, setStorageAccountSubject } =
        await import('./storageKeys')

      setStorageAccountSubject('account-a')
      const first = getAccountStorageScope()
      setStorageAccountSubject('account-b')

      expect(first).toBe('account-a:personal')
      expect(getAccountStorageScope()).toBe('account-b:personal')
    })

    it('scopes a signed-out Cloud page apart from every account', async () => {
      const { getAccountStorageScope, setStorageAccountSubject } =
        await import('./storageKeys')

      setStorageAccountSubject(null)

      expect(getAccountStorageScope()).toBe('unauthenticated:personal')
    })

    it('scopes API-key sessions by the validated key account', async () => {
      const {
        getAccountStorageScope,
        setStorageAccountSubject,
        setStorageApiKeySubject,
      } = await import('./storageKeys')

      setStorageAccountSubject(null)
      setStorageApiKeySubject('key-account-a')
      const first = getAccountStorageScope()
      setStorageApiKeySubject('key-account-b')

      expect(first).toBe('key-account-a:personal')
      expect(getAccountStorageScope()).toBe('key-account-b:personal')
    })

    it('stays workspace-only off Cloud', async () => {
      mockDistributionTypes.isCloud = false
      const { getAccountStorageScope, setStorageAccountSubject } =
        await import('./storageKeys')

      setStorageAccountSubject('account-a')

      expect(getAccountStorageScope()).toBe('personal')
    })
  })

  describe('getWorkspaceId', () => {
    it('returns personal when no workspace is set', async () => {
      const { getWorkspaceId } = await import('./storageKeys')
      expect(getWorkspaceId()).toBe('personal')
    })

    it('returns personal for personal workspace type', async () => {
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'personal', id: null }),
      )
      const { getWorkspaceId } = await import('./storageKeys')
      expect(getWorkspaceId()).toBe('personal')
    })

    it('returns workspace ID for team workspace', async () => {
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-abc-123' }),
      )
      const { getWorkspaceId } = await import('./storageKeys')
      expect(getWorkspaceId()).toBe('ws-abc-123')
    })

    it('keeps local workflow storage in the personal namespace', async () => {
      mockDistributionTypes.isCloud = false
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-abc-123' }),
      )
      const { getWorkspaceId } = await import('./storageKeys')

      expect(getWorkspaceId()).toBe('personal')
    })

    it('returns personal when JSON parsing fails', async () => {
      sessionStorage.setItem('Comfy.Workspace.Current', 'invalid-json')
      const { getWorkspaceId } = await import('./storageKeys')
      expect(getWorkspaceId()).toBe('personal')
    })

    it('returns personal when workspace has no id', async () => {
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: '' }),
      )
      const { getWorkspaceId } = await import('./storageKeys')
      expect(getWorkspaceId()).toBe('personal')
    })

    it('reads fresh value on each call (not cached)', async () => {
      const { getWorkspaceId } = await import('./storageKeys')

      // Initially no workspace set
      expect(getWorkspaceId()).toBe('personal')

      // Set workspace after import
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-new' }),
      )

      // Should read the new value (not cached 'personal')
      expect(getWorkspaceId()).toBe('ws-new')

      // Change workspace again
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-another' }),
      )

      expect(getWorkspaceId()).toBe('ws-another')
    })
  })

  describe('getWorkflowPersistenceScope', () => {
    it.for([
      { projectId: undefined, scope: 'ws-abc-123' },
      { projectId: 'proj-studio', scope: 'ws-abc-123~proj-studio' },
    ])(
      'scopes drafts and tabs to project $projectId',
      async ({ projectId, scope }) => {
        sessionStorage.setItem(
          'Comfy.Workspace.Current',
          JSON.stringify({ type: 'team', id: 'ws-abc-123' }),
        )
        const { setSelectedProjectId } =
          await import('@/platform/remote/ingest/selectedProject')
        setSelectedProjectId(projectId)
        const { getWorkflowPersistenceScope } = await import('./storageKeys')

        expect(getWorkflowPersistenceScope()).toBe(scope)
      },
    )
  })

  describe('StorageKeys', () => {
    it('generates draftIndex key with workspace scope', async () => {
      const { StorageKeys } = await import('./storageKeys')

      expect(StorageKeys.draftIndex('ws-123')).toBe(
        'Comfy.Workflow.DraftIndex.v2:ws-123',
      )
    })

    it('generates draftPayload key with hash', async () => {
      const { StorageKeys } = await import('./storageKeys')
      const key = StorageKeys.draftPayload('workflows/test.json', 'ws-1')

      expect(key).toMatch(/^Comfy\.Workflow\.Draft\.v2:ws-1:[0-9a-f]{8}$/)
    })

    it('generates consistent draftKey from path', async () => {
      const { StorageKeys } = await import('./storageKeys')
      const key1 = StorageKeys.draftKey('workflows/test.json')
      const key2 = StorageKeys.draftKey('workflows/test.json')

      expect(key1).toBe(key2)
      expect(key1).toMatch(/^[0-9a-f]{8}$/)
    })

    it('generates activePath key with clientId', async () => {
      const { StorageKeys } = await import('./storageKeys')
      expect(StorageKeys.activePath('client-abc')).toBe(
        'Comfy.Workflow.ActivePath:client-abc',
      )
    })

    it('generates openPaths key with clientId', async () => {
      const { StorageKeys } = await import('./storageKeys')
      expect(StorageKeys.openPaths('client-abc')).toBe(
        'Comfy.Workflow.OpenPaths:client-abc',
      )
    })

    it('scopes Agent persistence keys to the workspace', async () => {
      const { StorageKeys } = await import('./storageKeys')

      expect(StorageKeys.agentThread('ws-123')).toBe(
        'Comfy.Agent.ThreadId:ws-123',
      )
      expect(StorageKeys.agentWorkflowTabBindings('ws-123')).toBe(
        'Comfy.Agent.WorkflowTabBindings:ws-123',
      )
      expect(StorageKeys.agentChatTitles('ws-123')).toBe(
        'Comfy.Agent.ChatTitles:ws-123',
      )
      expect(StorageKeys.agentDeletedThreads('ws-123')).toBe(
        'Comfy.Agent.DeletedThreads:ws-123',
      )
      expect(StorageKeys.agentPendingSendDraft('ws-123')).toBe(
        'Comfy.Agent.PendingSendDraft:ws-123',
      )
    })

    it('exposes prefix patterns for cleanup', async () => {
      const { StorageKeys } = await import('./storageKeys')

      expect(StorageKeys.prefixes.draftIndex).toBe(
        'Comfy.Workflow.DraftIndex.v2:',
      )
      expect(StorageKeys.prefixes.draftPayload).toBe('Comfy.Workflow.Draft.v2:')
      expect(StorageKeys.prefixes.activePath).toBe('Comfy.Workflow.ActivePath:')
      expect(StorageKeys.prefixes.openPaths).toBe('Comfy.Workflow.OpenPaths:')
    })
  })
})
