import type { BrowserContext, Page } from '@playwright/test'

import type {
  Member,
  WorkspaceWithRole,
} from '@/platform/workspace/api/workspaceApi'

import { currentWorkspace } from '@e2e/fixtures/data/webSession'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

export const MOCK_WORKSPACE_TOKEN = 'mock-workspace-token'

export function workspace(
  type: 'personal' | 'team',
  role: 'owner' | 'member',
): WorkspaceWithRole {
  return {
    id: `ws-${type}`,
    name: type === 'team' ? 'My Team' : 'Personal Workspace',
    type,
    role,
    created_at: '2026-01-01T00:00:00Z',
    joined_at: '2026-01-01T00:00:00Z',
  }
}

export function member(
  overrides: Partial<Member> & Pick<Member, 'email' | 'role'>,
): Member {
  return {
    id: `user-${overrides.email}`,
    name: overrides.email,
    joined_at: '2026-01-01T00:00:00Z',
    is_original_owner: false,
    ...overrides,
  }
}

/**
 * Stub `POST /api/auth/token` with a valid workspace token for `ws`. Without
 * this the mint fails and auth cannot resolve the active workspace.
 */
export async function mockWorkspaceTokenMint(
  routeTarget: Page | BrowserContext,
  ws: Pick<WorkspaceWithRole, 'id' | 'name' | 'type' | 'role'>,
) {
  await routeTarget.route('**/api/auth/token', (r) =>
    r.fulfill(
      jsonRoute({
        token: MOCK_WORKSPACE_TOKEN,
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        user_id: 'uid-1',
        workspace: { id: ws.id, name: ws.name, type: ws.type },
        role: ws.role,
        permissions: [],
      }),
    ),
  )
}

/**
 * Stub `GET /api/workspaces` with the roster and the session's
 * `GET /api/workspaces/current` for whichever of them the request selects.
 */
export async function mockWorkspaceList(
  routeTarget: Page | BrowserContext,
  workspaces: WorkspaceWithRole[],
): Promise<void> {
  await routeTarget.route('**/api/workspaces', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill(jsonRoute({ workspaces }))
  })
  await routeTarget.route('**/api/workspaces/current', async (route) => {
    const workspaceId = await route
      .request()
      .headerValue('x-comfy-workspace-id')
    const selected = workspaces.find(({ id }) => id === workspaceId)
    await route.fulfill(
      selected ? jsonRoute(currentWorkspace(selected)) : { status: 404 },
    )
  })
}

/**
 * Stub the workspace resolution + members list so the cloud app boots into the
 * given workspace with the given roster (drives the original-owner gate).
 */
export async function mockWorkspace(
  routeTarget: Page | BrowserContext,
  ws: WorkspaceWithRole,
  members: Member[],
) {
  await mockWorkspaceList(routeTarget, [ws])
  await mockWorkspaceTokenMint(routeTarget, ws)
  await routeTarget.route('**/api/workspace/members**', (r) =>
    r.fulfill(
      jsonRoute({
        members,
        pagination: { offset: 0, limit: 50, total: members.length },
      }),
    ),
  )
}

/** Refuse the deployment listing the way a workspace outside the rollout sees it. */
export async function mockDeploymentRolloutRefusal(
  routeTarget: Page | BrowserContext,
): Promise<void> {
  await routeTarget.route('**/api/workspaces/*/deployments', (route) =>
    route.fulfill({
      ...jsonRoute({ error: 'Deployment selection is outside the rollout' }),
      status: 403,
    }),
  )
}
