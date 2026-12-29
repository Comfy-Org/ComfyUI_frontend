import type { WorkflowListResponse } from '@comfyorg/ingest-types'
import {
  PROJECTS_WITH_VIEWER,
  VIEWER_PROJECT,
  VIEWER_PROJECT_WORKFLOW,
  VIEWER_PROJECT_WORKFLOW_CONTENT,
  VIEWER_WRITE_REFUSED,
} from '@e2e/fixtures/data/cloudProjects'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Page, Route } from '@playwright/test'

export interface RecordedWrite {
  method: string
  path: string
}

function refuseWrite(route: Route, writes: RecordedWrite[]) {
  const req = route.request()
  writes.push({ method: req.method(), path: new URL(req.url()).pathname })
  return route.fulfill({ ...jsonRoute(VIEWER_WRITE_REFUSED), status: 403 })
}

/**
 * Serves a project list with Default and a view-only project, the view-only
 * project's one workflow, and records (and refuses) every workflow or userdata
 * write so a test can assert that a viewer sent none.
 */
export async function mockViewerProject(page: Page): Promise<RecordedWrite[]> {
  const writes: RecordedWrite[] = []

  await page.route('**/api/projects', (route) =>
    route.fulfill(jsonRoute(PROJECTS_WITH_VIEWER)),
  )
  await page.route('**/api/userdata**', (route) =>
    route.request().method() === 'GET'
      ? route.fallback()
      : refuseWrite(route, writes),
  )
  await page.route('**/api/workflows**', (route) => {
    const req = route.request()
    if (req.method() !== 'GET') return refuseWrite(route, writes)

    const { pathname } = new URL(req.url())
    if (pathname.endsWith('/api/workflows')) {
      const rows =
        req.headers()['x-comfy-project-id'] === VIEWER_PROJECT.id
          ? [VIEWER_PROJECT_WORKFLOW]
          : []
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
    if (pathname.endsWith(`/api/workflows/${VIEWER_PROJECT_WORKFLOW.id}`)) {
      return route.fulfill(jsonRoute(VIEWER_PROJECT_WORKFLOW))
    }
    if (
      pathname.endsWith(`/api/workflows/${VIEWER_PROJECT_WORKFLOW.id}/content`)
    ) {
      return route.fulfill(jsonRoute(VIEWER_PROJECT_WORKFLOW_CONTENT))
    }
    return route.fulfill({ status: 404, body: '' })
  })

  return writes
}

/** Marks the active graph modified the way a canvas edit does. */
export async function editActiveGraph(page: Page) {
  await page.evaluate(() => {
    const graph = window.app!.graph
    document.dispatchEvent(
      new CustomEvent('litegraph:canvas', {
        detail: { subType: 'before-change' },
      }),
    )
    graph.extra = { ...graph.extra, editedAt: Date.now() }
    graph.change()
    document.dispatchEvent(
      new CustomEvent('litegraph:canvas', {
        detail: { subType: 'after-change' },
      }),
    )
  })
}
