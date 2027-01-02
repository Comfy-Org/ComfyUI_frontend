import type {
  ListProjectsResponse,
  ProjectPermissionLevel,
} from '@comfyorg/ingest-types'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import {
  frozenProject,
  listProjectsAtLimit,
  listProjectsByRole,
  projectRoles,
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { satisfiesProjectPermission } from '@/platform/workspace/projects/satisfiesProjectPermission'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

vi.mock(import('@/platform/workspace/api/projectsApi'))

function snapshotCapabilities(
  can: ReturnType<typeof useProjectPermissions>['can'],
) {
  return {
    projectWrite: can('project', 'write'),
    membersRead: can('project.members', 'read'),
    membersWrite: can('project.members', 'write'),
    deploymentsRead: can('project.deployments', 'read'),
    deploymentsWrite: can('project.deployments', 'write'),
    workflowWriteOwn: can('project.workflow', 'write_own'),
    workflowWrite: can('project.workflow', 'write'),
    queueWriteOwn: can('project.queue', 'write_own'),
    queueWriteAll: can('project.queue', 'write_all'),
    assetsWriteOwn: can('project.assets', 'write_own'),
    assetsWriteAll: can('project.assets', 'write_all'),
    usageReadOwn: can('project.usage', 'read_own'),
    usageReadAll: can('project.usage', 'read_all'),
  }
}

async function loadAndSelect(
  response: ListProjectsResponse,
  projectId: string,
) {
  vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
  const store = useProjectsStore()
  await store.load()
  store.select(projectId)
  return store
}

beforeEach(() => {
  setSelectedProjectId(undefined)
  clearProjectWorkflowMeta()
})

describe('satisfiesProjectPermission', () => {
  it.for<
    [
      actual: ProjectPermissionLevel | undefined,
      required: ProjectPermissionLevel,
      expected: boolean,
    ]
  >([
    [undefined, 'read', false],
    [undefined, 'read_own', false],
    ['unknown_level' as ProjectPermissionLevel, 'read', false],
    ['write_all', 'unknown_level' as ProjectPermissionLevel, false],
    ['read', 'read', true],
    ['read', 'read_own', true],
    ['read', 'read_all', true],
    ['read', 'write', false],
    ['read', 'write_own', false],
    ['write', 'read', true],
    ['write', 'write', true],
    ['write', 'write_own', true],
    ['write', 'write_all', true],
    ['read_own', 'read_own', true],
    ['read_own', 'read_all', false],
    ['read_own', 'read', false],
    ['read_own', 'write_own', false],
    ['read_all', 'read_own', true],
    ['read_all', 'read_all', true],
    ['read_all', 'read', true],
    ['read_all', 'write_own', false],
    ['read_all', 'write_all', false],
    ['write_own', 'read_own', true],
    ['write_own', 'write_own', true],
    ['write_own', 'read_all', false],
    ['write_own', 'write_all', false],
    ['write_own', 'write', false],
    ['write_all', 'read_own', true],
    ['write_all', 'read_all', true],
    ['write_all', 'write_own', true],
    ['write_all', 'write_all', true],
    ['write_all', 'write', true],
  ])(
    'satisfiesProjectPermission(%s, %s) === %s',
    ([actual, required, expected]) => {
      expect(satisfiesProjectPermission(actual, required)).toBe(expected)
    },
  )
})

describe('useProjectPermissions by role in a non-default project', () => {
  const adminExpectation = {
    projectWrite: true,
    membersRead: true,
    membersWrite: true,
    deploymentsRead: true,
    deploymentsWrite: true,
    workflowWriteOwn: true,
    workflowWrite: true,
    queueWriteOwn: true,
    queueWriteAll: true,
    assetsWriteOwn: true,
    assetsWriteAll: true,
    usageReadOwn: true,
    usageReadAll: true,
  }

  it.for([
    [
      'viewer',
      listProjectsByRole.viewer,
      {
        projectWrite: false,
        membersRead: true,
        membersWrite: false,
        deploymentsRead: true,
        deploymentsWrite: false,
        workflowWriteOwn: false,
        workflowWrite: false,
        queueWriteOwn: false,
        queueWriteAll: false,
        assetsWriteOwn: false,
        assetsWriteAll: false,
        usageReadOwn: true,
        usageReadAll: false,
      },
    ],
    [
      'editor',
      listProjectsByRole.editor,
      {
        projectWrite: false,
        membersRead: true,
        membersWrite: false,
        deploymentsRead: true,
        deploymentsWrite: true,
        workflowWriteOwn: true,
        workflowWrite: true,
        queueWriteOwn: true,
        queueWriteAll: false,
        assetsWriteOwn: true,
        assetsWriteAll: false,
        usageReadOwn: true,
        usageReadAll: false,
      },
    ],
    ['project_admin', listProjectsByRole.projectAdmin, adminExpectation],
    ['workspace_admin', listProjectsByRole.workspaceAdmin, adminExpectation],
    ['owner', listProjectsByRole.owner, adminExpectation],
  ] as const)(
    'matches server permissions for %s',
    async ([, response, expected]) => {
      await loadAndSelect(response, 'proj-studio')
      const { can } = useProjectPermissions()

      expect(snapshotCapabilities(can)).toEqual(expected)
    },
  )
})

describe('useProjectPermissions in default, frozen, and projects-off states', () => {
  const defaultProjectExpectation = {
    projectWrite: false,
    membersRead: true,
    membersWrite: false,
    deploymentsRead: true,
    deploymentsWrite: true,
    workflowWriteOwn: true,
    workflowWrite: false,
    queueWriteOwn: true,
    queueWriteAll: false,
    assetsWriteOwn: true,
    assetsWriteAll: false,
    usageReadOwn: true,
    usageReadAll: false,
  }

  it.for([
    ['viewer', listProjectsByRole.viewer],
    ['editor', listProjectsByRole.editor],
    ['project_admin', listProjectsByRole.projectAdmin],
    ['workspace_admin', listProjectsByRole.workspaceAdmin],
    ['owner', listProjectsByRole.owner],
  ] as const)(
    'keeps default-project permissions identical for %s (including read_own usage)',
    async ([, response]) => {
      await loadAndSelect(response, 'proj-default')
      const { can } = useProjectPermissions()

      expect(snapshotCapabilities(can)).toEqual(defaultProjectExpectation)
    },
  )

  it('denies all writes while keeping reads on a frozen project', async () => {
    await loadAndSelect(listProjectsAtLimit, frozenProject.id)
    const { can } = useProjectPermissions()

    expect(snapshotCapabilities(can)).toEqual({
      projectWrite: false,
      membersRead: true,
      membersWrite: false,
      deploymentsRead: true,
      deploymentsWrite: false,
      workflowWriteOwn: false,
      workflowWrite: false,
      queueWriteOwn: false,
      queueWriteAll: false,
      assetsWriteOwn: false,
      assetsWriteAll: false,
      usageReadOwn: true,
      usageReadAll: true,
    })
  })

  it('returns true for every check when projects are unavailable', async () => {
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('off', 403, 'projects_not_available'),
    )
    const store = useProjectsStore()
    await store.load()
    const { permissions, can } = useProjectPermissions()

    expect(permissions.value).toBeUndefined()
    expect(snapshotCapabilities(can)).toEqual({
      projectWrite: true,
      membersRead: true,
      membersWrite: true,
      deploymentsRead: true,
      deploymentsWrite: true,
      workflowWriteOwn: true,
      workflowWrite: true,
      queueWriteOwn: true,
      queueWriteAll: true,
      assetsWriteOwn: true,
      assetsWriteAll: true,
      usageReadOwn: true,
      usageReadAll: true,
    })
  })

  it('updates reactively when the selected project changes', async () => {
    const store = await loadAndSelect(listProjectsByRole.viewer, 'proj-default')
    const { can } = useProjectPermissions()

    expect(can('project.queue', 'write_own')).toBe(true)
    expect(can('project.workflow', 'write_own')).toBe(true)
    expect(can('project.assets', 'write_own')).toBe(true)

    store.select('proj-studio')

    expect(can('project.queue', 'write_own')).toBe(false)
    expect(can('project.workflow', 'write_own')).toBe(false)
    expect(can('project.assets', 'write_own')).toBe(false)

    store.select('proj-default')

    expect(can('project.queue', 'write_own')).toBe(true)
    expect(can('project.workflow', 'write_own')).toBe(true)
    expect(can('project.assets', 'write_own')).toBe(true)
  })

  it('reads permissions as received rather than deriving from my_role', async () => {
    const studio = listProjectsByRole.owner.projects[1]
    const response: ListProjectsResponse = {
      ...listProjectsByRole.owner,
      projects: [
        listProjectsByRole.owner.projects[0],
        {
          ...studio,
          my_role: projectRoles.admin,
          permissions: {
            project: 'read',
            'project.queue': 'read_own',
            'project.workflow': 'read',
            'project.assets': 'read_own',
          },
        },
      ],
    }
    await loadAndSelect(response, 'proj-studio')
    const { can } = useProjectPermissions()

    expect(can('project', 'write')).toBe(false)
    expect(can('project.queue', 'write_own')).toBe(false)
    expect(can('project.workflow', 'write_own')).toBe(false)
    expect(can('project.assets', 'write_own')).toBe(false)
    expect(can('project.members', 'read')).toBe(false)
  })

  it.for<[string, ListProjectsResponse, string, boolean]>([
    [
      'frozen viewer',
      {
        ...listProjectsAtLimit,
        projects: [
          listProjectsAtLimit.projects[0],
          {
            ...frozenProject,
            my_role: projectRoles.viewer,
            can_cancel_runs: false,
          },
        ],
      },
      frozenProject.id,
      false,
    ],
    [
      'frozen editor',
      {
        ...listProjectsAtLimit,
        projects: [
          listProjectsAtLimit.projects[0],
          {
            ...frozenProject,
            my_role: projectRoles.editor,
            can_cancel_runs: true,
          },
        ],
      },
      frozenProject.id,
      true,
    ],
    [
      'frozen workspace admin or owner (no my_role)',
      {
        ...listProjectsAtLimit,
        projects: [
          listProjectsAtLimit.projects[0],
          { ...frozenProject, my_role: undefined, can_cancel_runs: true },
        ],
      },
      frozenProject.id,
      true,
    ],
    ['active viewer', listProjectsByRole.viewer, 'proj-studio', false],
    [
      'runner with can_cancel_runs false',
      listProjectsByRole.runner,
      'proj-studio',
      false,
    ],
  ])(
    'gates canCancelQueue from Project.can_cancel_runs for %s',
    async ([, response, projectId, expected]) => {
      await loadAndSelect(response, projectId)
      const { canCancelQueue } = useProjectPermissions()

      expect(canCancelQueue()).toBe(expected)
    },
  )

  it.for<[string, ListProjectsResponse, string, boolean]>([
    [
      'active editor with can_cancel_runs absent',
      {
        ...listProjectsByRole.editor,
        projects: [
          listProjectsByRole.editor.projects[0],
          {
            ...listProjectsByRole.editor.projects[1],
            can_cancel_runs: fromAny<boolean, unknown>(undefined),
          },
        ],
      },
      'proj-studio',
      false,
    ],
    [
      'active viewer with can_cancel_runs absent',
      {
        ...listProjectsByRole.viewer,
        projects: [
          listProjectsByRole.viewer.projects[0],
          {
            ...listProjectsByRole.viewer.projects[1],
            can_cancel_runs: fromAny<boolean, unknown>(undefined),
          },
        ],
      },
      'proj-studio',
      false,
    ],
    [
      'frozen editor with can_cancel_runs absent',
      {
        ...listProjectsAtLimit,
        projects: [
          listProjectsAtLimit.projects[0],
          {
            ...frozenProject,
            my_role: projectRoles.editor,
            can_cancel_runs: fromAny<boolean, unknown>(undefined),
          },
        ],
      },
      frozenProject.id,
      false,
    ],
    [
      'frozen viewer with can_cancel_runs absent',
      {
        ...listProjectsAtLimit,
        projects: [
          listProjectsAtLimit.projects[0],
          {
            ...frozenProject,
            my_role: projectRoles.viewer,
            can_cancel_runs: fromAny<boolean, unknown>(undefined),
          },
        ],
      },
      frozenProject.id,
      false,
    ],
    [
      'frozen owner (no my_role) with can_cancel_runs absent',
      {
        ...listProjectsAtLimit,
        projects: [
          listProjectsAtLimit.projects[0],
          {
            ...frozenProject,
            my_role: undefined,
            can_cancel_runs: fromAny<boolean, unknown>(undefined),
          },
        ],
      },
      frozenProject.id,
      false,
    ],
  ])(
    'fails closed when can_cancel_runs is absent for %s',
    async ([, response, projectId, expected]) => {
      await loadAndSelect(response, projectId)
      const { canCancelQueue } = useProjectPermissions()

      expect(canCancelQueue()).toBe(expected)
    },
  )

  it('prefers boolean Project.can_cancel_runs in both directions, fails closed when absent, and allows when projects are off', async () => {
    const viewerWithTrue: ListProjectsResponse = {
      ...listProjectsByRole.viewer,
      projects: [
        listProjectsByRole.viewer.projects[0],
        {
          ...listProjectsByRole.viewer.projects[1],
          can_cancel_runs: true,
        },
      ],
    }
    const editorWithFalse: ListProjectsResponse = {
      ...listProjectsByRole.editor,
      projects: [
        listProjectsByRole.editor.projects[0],
        {
          ...listProjectsByRole.editor.projects[1],
          can_cancel_runs: false,
        },
      ],
    }
    const editorWithAbsent: ListProjectsResponse = {
      ...listProjectsByRole.editor,
      projects: [
        listProjectsByRole.editor.projects[0],
        {
          ...listProjectsByRole.editor.projects[1],
          can_cancel_runs: fromAny<boolean, unknown>(undefined),
        },
      ],
    }

    const { canCancelQueue } = useProjectPermissions()
    expect(canCancelQueue()).toBe(true)

    await loadAndSelect(viewerWithTrue, 'proj-studio')
    expect(canCancelQueue()).toBe(true)

    await loadAndSelect(editorWithFalse, 'proj-studio')
    expect(canCancelQueue()).toBe(false)

    await loadAndSelect(editorWithAbsent, 'proj-studio')
    expect(canCancelQueue()).toBe(false)
  })

  it('checks existing workflows against their recorded project rather than the selected project', async () => {
    const writableStudio = {
      ...listProjectsByRole.editor.projects[1],
      id: 'proj-writable',
      name: 'Writable',
    }
    const readOnlyStudio = {
      ...listProjectsByRole.viewer.projects[1],
      id: 'proj-readonly',
      name: 'ReadOnly',
    }
    const response: ListProjectsResponse = {
      ...listProjectsByRole.editor,
      projects: [
        listProjectsByRole.editor.projects[0],
        writableStudio,
        readOnlyStudio,
      ],
    }
    await loadAndSelect(response, 'proj-readonly')
    const { can, canIn, canWriteWorkflow } = useProjectPermissions()

    setProjectWorkflowMeta('wf-from-writable', {
      id: 'remote-1',
      projectId: 'proj-writable',
      latestVersion: 1,
    })
    setProjectWorkflowMeta('wf-from-readonly', {
      id: 'remote-2',
      projectId: 'proj-readonly',
      latestVersion: 1,
    })

    expect(can('project.workflow', 'write_own')).toBe(false)
    expect(canIn('proj-writable', 'project.workflow', 'write_own')).toBe(true)
    expect(canIn('proj-unknown', 'project.workflow', 'write_own')).toBe(false)
    expect(
      canWriteWorkflow({ instanceId: 'wf-from-writable', isPersisted: true }),
    ).toBe(true)
    expect(
      canWriteWorkflow({ instanceId: 'wf-from-default', isPersisted: true }),
    ).toBe(true)
    expect(
      canWriteWorkflow({ instanceId: 'wf-from-readonly', isPersisted: true }),
    ).toBe(false)
    expect(
      canWriteWorkflow({ instanceId: 'wf-unsaved', isPersisted: false }),
    ).toBe(false)
  })

  it('checks canDuplicateWorkflow against the source project for unmodified saved project workflows and the selected project otherwise', async () => {
    const writableStudio = {
      ...listProjectsByRole.editor.projects[1],
      id: 'proj-writable',
      name: 'Writable',
    }
    const readOnlyStudio = {
      ...listProjectsByRole.viewer.projects[1],
      id: 'proj-readonly',
      name: 'ReadOnly',
    }
    const response: ListProjectsResponse = {
      ...listProjectsByRole.editor,
      projects: [
        listProjectsByRole.editor.projects[0],
        writableStudio,
        readOnlyStudio,
      ],
    }
    const store = await loadAndSelect(response, 'proj-readonly')
    const { canDuplicateWorkflow } = useProjectPermissions()

    setProjectWorkflowMeta('wf-from-writable', {
      id: 'remote-1',
      projectId: 'proj-writable',
      latestVersion: 1,
    })
    setProjectWorkflowMeta('wf-from-readonly', {
      id: 'remote-2',
      projectId: 'proj-readonly',
      latestVersion: 1,
    })

    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-from-writable',
        isModified: false,
        isTemporary: false,
      }),
    ).toBe(true)
    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-from-writable',
        isModified: true,
        isTemporary: false,
      }),
    ).toBe(false)
    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-from-writable',
        isModified: false,
        isTemporary: true,
      }),
    ).toBe(false)
    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-no-meta',
        isModified: false,
        isTemporary: false,
      }),
    ).toBe(false)

    store.select('proj-writable')

    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-from-readonly',
        isModified: false,
        isTemporary: false,
      }),
    ).toBe(false)
    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-from-readonly',
        isModified: true,
        isTemporary: false,
      }),
    ).toBe(true)
  })

  it('returns false when projects are available but the project or its permissions are missing', async () => {
    const response: ListProjectsResponse = {
      ...listProjectsByRole.owner,
      projects: [],
    }
    vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
    const store = useProjectsStore()
    await store.load()
    const {
      can,
      canIn,
      canWriteWorkflow,
      canDuplicateWorkflow,
      canCancelQueue,
    } = useProjectPermissions()

    expect(store.available).toBe(true)
    expect(can('project.queue', 'write_own')).toBe(false)
    expect(can('project.workflow', 'write_own')).toBe(false)
    expect(canIn('proj-missing', 'project.workflow', 'write_own')).toBe(false)
    expect(
      canWriteWorkflow({ instanceId: 'wf-persisted', isPersisted: true }),
    ).toBe(false)
    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-any',
        isModified: false,
        isTemporary: false,
      }),
    ).toBe(false)
    expect(canCancelQueue()).toBe(false)
  })

  it('returns true for canDuplicateWorkflow when projects are unavailable', async () => {
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('off', 403, 'projects_not_available'),
    )
    const store = useProjectsStore()
    await store.load()
    const { canDuplicateWorkflow } = useProjectPermissions()

    expect(
      canDuplicateWorkflow({
        instanceId: 'wf-any',
        isModified: false,
        isTemporary: false,
      }),
    ).toBe(true)
  })

  it.for([
    [
      'editor (write_own) on own job',
      listProjectsByRole.editor,
      'proj-studio',
      { can_cancel: true, can_delete: true },
      true,
      true,
    ],
    [
      'editor (write_own) on another member job',
      listProjectsByRole.editor,
      'proj-studio',
      { can_cancel: false, can_delete: false },
      false,
      false,
    ],
    [
      'project admin (write_all) on another member job',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      { can_cancel: true, can_delete: false },
      true,
      false,
    ],
    [
      'project admin (write_all) on own job',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      { can_cancel: true, can_delete: true },
      true,
      true,
    ],
    [
      'viewer (read_own) on job without per-job flags',
      listProjectsByRole.viewer,
      'proj-studio',
      {},
      false,
      false,
    ],
    [
      'editor (write_own) in non-default project with missing per-job flags fails closed',
      listProjectsByRole.editor,
      'proj-studio',
      {},
      false,
      false,
    ],
    [
      'project admin (write_all) in non-default project with missing per-job flags fails closed',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      {},
      false,
      false,
    ],
    [
      'default project on own job with flags present',
      listProjectsByRole.editor,
      'proj-default',
      { can_cancel: true, can_delete: true },
      true,
      true,
    ],
    [
      'default project with missing per-job flags falls back to project permissions',
      listProjectsByRole.editor,
      'proj-default',
      {},
      true,
      true,
    ],
    [
      'viewer (read_own) with explicit true overrides read-only project permissions',
      listProjectsByRole.viewer,
      'proj-studio',
      { can_cancel: true, can_delete: true },
      true,
      true,
    ],
    [
      'projects off honors explicit false flags',
      null,
      null,
      { can_cancel: false, can_delete: false },
      false,
      false,
    ],
    [
      'projects off defaults to true when job flags are absent',
      null,
      null,
      {},
      true,
      true,
    ],
  ] as const)(
    'gates canCancelJob and canDeleteJob for %s',
    async ([, response, projectId, job, expectedCancel, expectedDelete]) => {
      if (response) {
        vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }
      const { canCancelJob, canDeleteJob } = useProjectPermissions()

      expect(canCancelJob(job)).toBe(expectedCancel)
      expect(canDeleteJob(job)).toBe(expectedDelete)
    },
  )

  it.for([
    [
      'editor (write_own) on own asset',
      listProjectsByRole.editor,
      'proj-studio',
      { can_modify: true },
      true,
    ],
    [
      'editor (write_own) on another member asset',
      listProjectsByRole.editor,
      'proj-studio',
      { can_modify: false },
      false,
    ],
    [
      'project admin (write_all) on another member asset',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      { can_modify: true },
      true,
    ],
    [
      'editor (write_own) on asset without can_modify fails closed',
      listProjectsByRole.editor,
      'proj-studio',
      {},
      false,
    ],
    [
      'viewer (read_own) on asset without can_modify',
      listProjectsByRole.viewer,
      'proj-studio',
      {},
      false,
    ],
    [
      'default project on own asset',
      listProjectsByRole.editor,
      'proj-default',
      { can_modify: true },
      true,
    ],
    [
      'viewer (read_own) with explicit can_modify true overrides read-only project permissions',
      listProjectsByRole.viewer,
      'proj-studio',
      { can_modify: true },
      true,
    ],
    [
      'projects off honors explicit can_modify false',
      null,
      null,
      { can_modify: false },
      false,
    ],
    [
      'projects off defaults to true when can_modify is absent',
      null,
      null,
      {},
      true,
    ],
  ] as const)(
    'gates canModifyAsset for %s',
    async ([, response, projectId, asset, expected]) => {
      if (response) {
        vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }
      const { canModifyAsset } = useProjectPermissions()

      expect(canModifyAsset(asset)).toBe(expected)
    },
  )

  it('prefers boolean Asset.can_modify in both directions, fails closed when absent, and allows when projects are off', async () => {
    const { canModifyAsset } = useProjectPermissions()
    expect(canModifyAsset({})).toBe(true)
    expect(canModifyAsset({ can_modify: false })).toBe(false)

    await loadAndSelect(listProjectsByRole.viewer, 'proj-studio')
    expect(canModifyAsset({ can_modify: true })).toBe(true)
    expect(canModifyAsset({})).toBe(false)

    await loadAndSelect(listProjectsByRole.editor, 'proj-studio')
    expect(canModifyAsset({ can_modify: false })).toBe(false)
    expect(canModifyAsset({})).toBe(false)
  })

  it('fails closed for per-item helpers when projects are available but permissions are missing', async () => {
    const response: ListProjectsResponse = {
      ...listProjectsByRole.owner,
      projects: [],
    }
    vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
    const store = useProjectsStore()
    await store.load()
    const { canCancelJob, canDeleteJob, canModifyAsset } =
      useProjectPermissions()

    expect(canCancelJob({})).toBe(false)
    expect(canDeleteJob({})).toBe(false)
    expect(canModifyAsset({})).toBe(false)
  })

  it.for([
    ['runner (read)', listProjectsByRole.runner, false],
    ['viewer (read)', listProjectsByRole.viewer, false],
    ['builder (write)', listProjectsByRole.builder, true],
    ['editor (write)', listProjectsByRole.editor, true],
    ['project admin (write)', listProjectsByRole.projectAdmin, true],
  ] as const)(
    'gates canWriteWorkflow on another member workflow for %s',
    async ([, response, expected]) => {
      vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
      const store = useProjectsStore()
      await store.load()
      store.select('proj-studio')
      setProjectWorkflowMeta('wf-other-member', {
        id: 'remote-other',
        projectId: 'proj-studio',
        delete_restorable: true,
        latestVersion: 1,
      })
      const { canWriteWorkflow } = useProjectPermissions()

      expect(
        canWriteWorkflow({ instanceId: 'wf-other-member', isPersisted: true }),
      ).toBe(expected)
    },
  )

  it.for([
    [
      'is_immutable true overrides can_modify true',
      null,
      null,
      { is_immutable: true, can_modify: true },
      false,
    ],
    [
      'can_modify true with is_immutable omitted is editable',
      listProjectsByRole.viewer,
      'proj-studio',
      { can_modify: true },
      true,
    ],
    [
      'can_modify false is not editable',
      null,
      null,
      { is_immutable: false, can_modify: false },
      false,
    ],
    ['both absent defaults to not editable', null, null, {}, false],
    [
      'is_immutable false with can_modify absent on viewer is not editable',
      listProjectsByRole.viewer,
      'proj-studio',
      { is_immutable: false },
      false,
    ],
    [
      'is_immutable false with can_modify absent when projects off is editable',
      null,
      null,
      { is_immutable: false },
      true,
    ],
  ] as const)(
    'gates canEditAssetMetadata when %s',
    async ([, response, projectId, asset, expected]) => {
      if (response) {
        vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }
      const { canEditAssetMetadata } = useProjectPermissions()

      expect(canEditAssetMetadata(asset)).toBe(expected)
    },
  )
})

describe('canShareWorkflow', () => {
  function withCanPublish(
    projectId: string,
    canPublish: boolean,
  ): ListProjectsResponse {
    return {
      ...listProjectsByRole.owner,
      projects: listProjectsByRole.owner.projects.map((project) =>
        project.id === projectId
          ? { ...project, can_publish: canPublish }
          : project,
      ),
    }
  }

  it.for([
    ['offers', 'proj-default', true],
    ['hides', 'proj-default', false],
    ['offers', 'proj-studio', true],
    ['hides', 'proj-studio', false],
  ] as const)(
    '%s Share in %s when can_publish is %s',
    async ([, projectId, canPublish]) => {
      await loadAndSelect(withCanPublish(projectId, canPublish), projectId)
      const { canShareWorkflow } = useProjectPermissions()

      expect(canShareWorkflow()).toBe(canPublish)
    },
  )

  it('offers Share when Projects is unavailable', () => {
    const { canShareWorkflow } = useProjectPermissions()

    expect(canShareWorkflow()).toBe(true)
  })
})
