import type {
  ListProjectsResponse,
  WorkflowListResponse,
  WorkflowResponse,
  WorkflowVersionContentResponse,
  WorkflowVersionResponse,
} from '@comfyorg/ingest-types'
import type { Page, Route } from '@playwright/test'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

export interface SavedUserdataRequest {
  path: string
  projectId: string | null
}

function listUserdataFiles(
  files: Map<string, string>,
  url: URL,
): Array<{ path: string; size: number; modified: number }> {
  const dir = url.searchParams.get('dir') ?? ''
  const prefix = dir ? `${dir.replace(/\/+$/, '')}/` : ''
  return [...files.entries()]
    .filter(([filePath]) => filePath.startsWith(prefix))
    .map(([filePath, content]) => ({
      path: filePath.slice(prefix.length),
      size: content.length,
      modified: 1_700_000_000,
    }))
}

function userdataFilePath(url: URL): string {
  const encodedFile = url.pathname.split('/api/userdata/')[1]
  return encodedFile ? decodeURIComponent(encodedFile) : ''
}

function readUserdataFile(files: Map<string, string>, url: URL) {
  const content = files.get(userdataFilePath(url))
  if (!content) return { status: 404, body: 'Not found' }
  return { status: 200, contentType: 'application/json', body: content }
}

function writeUserdataFile(
  files: Map<string, string>,
  savedRequests: SavedUserdataRequest[],
  url: URL,
  body: string,
  projectId: string | null,
) {
  const filePath = userdataFilePath(url)
  files.set(filePath, body)
  savedRequests.push({ path: filePath, projectId })
  return jsonRoute({
    path: filePath.replace(/^workflows\//, ''),
    size: body.length,
    modified: Math.floor(Date.now() / 1000),
  })
}

interface MockProjectWorkflow {
  filePath: string
  row: WorkflowResponse
}

function buildProjectWorkflows(
  files: Map<string, string>,
  projectsResponse: ListProjectsResponse,
): Map<string, MockProjectWorkflow> {
  const nonDefaultProject = projectsResponse.projects.find((p) => !p.is_default)
  const projectId = nonDefaultProject?.id ?? 'proj-studio'
  const rows = new Map<string, MockProjectWorkflow>()
  for (const filePath of files.keys()) {
    if (!filePath.startsWith('workflows/')) continue
    const name = filePath.replace(/^workflows\//, '').replace(/\.json$/, '')
    const id = `wf-${name}`
    rows.set(id, {
      filePath,
      row: {
        id,
        name,
        latest_version: 1,
        project_id: projectId,
        created_at: '2026-01-01T00:00:00Z',
        created_by: 'u-alice',
        updated_at: '2026-01-02T00:00:00Z',
      },
    })
  }
  return rows
}

function listProjectWorkflows(
  route: Route,
  projectWorkflows: Map<string, MockProjectWorkflow>,
) {
  const projectId = route.request().headers()['x-comfy-project-id'] ?? null
  const rows = [...projectWorkflows.values()]
    .filter(({ row }) => !projectId || row.project_id === projectId)
    .map(({ row }) => row)
  const body: WorkflowListResponse = {
    data: rows,
    pagination: {
      has_more: false,
      limit: 100,
      offset: 0,
      total: rows.length,
    },
  }
  return route.fulfill(jsonRoute(body))
}

function readProjectWorkflowContent(
  route: Route,
  files: Map<string, string>,
  entry: MockProjectWorkflow,
) {
  const raw = files.get(entry.filePath) ?? '{}'
  return route.fulfill(
    jsonRoute({
      id: `ver-${entry.row.latest_version}`,
      version: entry.row.latest_version,
      created_at: entry.row.updated_at,
      created_by: entry.row.created_by,
      workflow_json: JSON.parse(raw),
    } satisfies WorkflowVersionContentResponse),
  )
}

function writeProjectWorkflowVersion(
  route: Route,
  files: Map<string, string>,
  entry: MockProjectWorkflow,
  savedRequests: SavedUserdataRequest[],
) {
  const body = JSON.parse(route.request().postData() ?? '{}') as {
    workflow_json?: Record<string, unknown>
  }
  files.set(entry.filePath, JSON.stringify(body.workflow_json ?? {}))
  entry.row.latest_version += 1
  savedRequests.push({
    path: entry.filePath,
    projectId: entry.row.project_id ?? null,
  })
  return route.fulfill(
    jsonRoute({
      id: `ver-${entry.row.latest_version}`,
      version: entry.row.latest_version,
      latest_version: entry.row.latest_version,
      created_at: new Date().toISOString(),
      created_by: entry.row.created_by,
    } satisfies WorkflowVersionResponse),
  )
}

function dispatchWorkflowItemRoute(
  route: Route,
  method: string,
  suffix: string,
  files: Map<string, string>,
  entry: MockProjectWorkflow,
  savedRequests: SavedUserdataRequest[],
) {
  if (method === 'GET' && suffix === '') {
    return route.fulfill(jsonRoute(entry.row))
  }
  if (method === 'GET' && suffix === '/content') {
    return readProjectWorkflowContent(route, files, entry)
  }
  if (method === 'POST' && suffix === '/versions') {
    return writeProjectWorkflowVersion(route, files, entry, savedRequests)
  }
  return route.fulfill({ status: 404, body: '' })
}

function handleProjectWorkflowRoute(
  route: Route,
  files: Map<string, string>,
  projectWorkflows: Map<string, MockProjectWorkflow>,
  savedRequests: SavedUserdataRequest[],
) {
  const method = route.request().method()
  const pathname = new URL(route.request().url()).pathname
  if (method === 'GET' && pathname.endsWith('/api/workflows')) {
    return listProjectWorkflows(route, projectWorkflows)
  }
  const match = pathname.match(
    /\/api\/workflows\/([^/]+)(\/content|\/versions)?$/,
  )
  const entry = match ? projectWorkflows.get(match[1]) : undefined
  if (!entry) return route.fulfill({ status: 404, body: '' })
  return dispatchWorkflowItemRoute(
    route,
    method,
    match?.[2] ?? '',
    files,
    entry,
    savedRequests,
  )
}

export async function mockWorkspaceUserdata(
  page: Page,
  projectsResponse: ListProjectsResponse,
  initialFiles: Record<string, string>,
): Promise<{ savedRequests: SavedUserdataRequest[] }> {
  const files = new Map<string, string>(Object.entries(initialFiles))
  const projectWorkflows = buildProjectWorkflows(files, projectsResponse)
  const savedRequests: SavedUserdataRequest[] = []

  await page.route('**/api/projects', (route) =>
    route.fulfill(jsonRoute(projectsResponse)),
  )
  await page.route('**/api/workflows**', (route) =>
    handleProjectWorkflowRoute(route, files, projectWorkflows, savedRequests),
  )
  await page.route('**/api/userdata', (route) =>
    route.fulfill(
      jsonRoute(listUserdataFiles(files, new URL(route.request().url()))),
    ),
  )
  await page.route('**/api/userdata?**', (route) =>
    route.fulfill(
      jsonRoute(listUserdataFiles(files, new URL(route.request().url()))),
    ),
  )
  await page.route('**/api/userdata/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET') {
      return route.fulfill(readUserdataFile(files, url))
    }
    if (request.method() === 'POST') {
      const projectId: string | null =
        request.headers()['x-comfy-project-id'] || null
      return route.fulfill(
        writeUserdataFile(
          files,
          savedRequests,
          url,
          request.postData() ?? '{}',
          projectId,
        ),
      )
    }
    return route.fulfill(jsonRoute({}))
  })

  return { savedRequests }
}
