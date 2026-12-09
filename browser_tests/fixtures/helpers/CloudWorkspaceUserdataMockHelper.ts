import type { ListProjectsResponse } from '@comfyorg/ingest-types'
import type { Page } from '@playwright/test'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

export interface SavedUserdataRequest {
  path: string
  projectId: string | null
}

function listUserdataFiles(
  files: Map<string, string>,
  url: URL
): Array<{ path: string; size: number; modified: number }> {
  const dir = url.searchParams.get('dir') ?? ''
  const prefix = dir ? `${dir.replace(/\/+$/, '')}/` : ''
  return [...files.entries()]
    .filter(([filePath]) => filePath.startsWith(prefix))
    .map(([filePath, content]) => ({
      path: filePath.slice(prefix.length),
      size: content.length,
      modified: 1_700_000_000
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
  projectId: string | null
) {
  const filePath = userdataFilePath(url)
  files.set(filePath, body)
  savedRequests.push({ path: filePath, projectId })
  return jsonRoute({
    path: filePath.replace(/^workflows\//, ''),
    size: body.length,
    modified: Math.floor(Date.now() / 1000)
  })
}

export async function mockWorkspaceUserdata(
  page: Page,
  projectsResponse: ListProjectsResponse,
  initialFiles: Record<string, string>
): Promise<{ savedRequests: SavedUserdataRequest[] }> {
  const files = new Map<string, string>(Object.entries(initialFiles))
  const savedRequests: SavedUserdataRequest[] = []

  await page.route('**/api/projects', (route) =>
    route.fulfill(jsonRoute(projectsResponse))
  )
  await page.route('**/api/userdata', (route) =>
    route.fulfill(
      jsonRoute(listUserdataFiles(files, new URL(route.request().url())))
    )
  )
  await page.route('**/api/userdata?**', (route) =>
    route.fulfill(
      jsonRoute(listUserdataFiles(files, new URL(route.request().url())))
    )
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
          projectId
        )
      )
    }
    return route.fulfill(jsonRoute({}))
  })

  return { savedRequests }
}
