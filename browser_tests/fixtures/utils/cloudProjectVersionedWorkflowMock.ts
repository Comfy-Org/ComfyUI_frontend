import type {
  CreateWorkflowVersionRequest,
  WorkflowListResponse,
  WorkflowResponse,
  WorkflowVersionContentResponse,
  WorkflowVersionResponse,
} from '@comfyorg/ingest-types'
import {
  EDITABLE_PROJECT,
  EDITABLE_PROJECT_WORKFLOW,
  EDITABLE_PROJECT_WORKFLOW_CONTENT,
  PROJECTS_WITH_EDITABLE,
  WORKFLOW_VERSION_CONFLICT,
} from '@e2e/fixtures/data/cloudProjects'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Page, Route } from '@playwright/test'

interface AnsweredSave {
  baseVersion: number
  status: 201 | 409
}

/**
 * Serves one editable project workflow and, like the server, accepts a save
 * only when its `base_version` is the latest version. Saves wait for
 * `releaseSaves()` before they are applied.
 */
export async function mockVersionedProjectWorkflow(page: Page) {
  const answeredSaves: AnsweredSave[] = []
  let latest: WorkflowVersionContentResponse = EDITABLE_PROJECT_WORKFLOW_CONTENT
  let receivedSaves = 0
  let releaseSaves = () => {}
  const savesReleased = new Promise<void>((resolve) => {
    releaseSaves = resolve
  })

  const currentRow = (): WorkflowResponse => ({
    ...EDITABLE_PROJECT_WORKFLOW,
    latest_version: latest.version,
  })

  async function answerSave(route: Route) {
    const save: CreateWorkflowVersionRequest = route.request().postDataJSON()
    receivedSaves++
    await savesReleased
    if (save.base_version !== latest.version) {
      answeredSaves.push({ baseVersion: save.base_version, status: 409 })
      return route.fulfill({
        ...jsonRoute(WORKFLOW_VERSION_CONFLICT),
        status: 409,
      })
    }
    const version = latest.version + 1
    latest = {
      ...latest,
      id: `ver-${version}`,
      version,
      workflow_json: save.workflow_json,
    }
    answeredSaves.push({ baseVersion: save.base_version, status: 201 })
    const saved: WorkflowVersionResponse = {
      id: latest.id,
      version,
      latest_version: version,
      created_at: latest.created_at,
      created_by: latest.created_by,
    }
    return route.fulfill({ ...jsonRoute(saved), status: 201 })
  }

  await page.route('**/api/projects', (route) =>
    route.fulfill(jsonRoute(PROJECTS_WITH_EDITABLE)),
  )
  await page.route('**/api/workflows**', (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const workflowPath = `/api/workflows/${EDITABLE_PROJECT_WORKFLOW.id}`
    if (
      request.method() === 'POST' &&
      pathname.endsWith(`${workflowPath}/versions`)
    ) {
      return answerSave(route)
    }
    if (request.method() !== 'GET') return route.fallback()
    if (pathname.endsWith('/api/workflows')) {
      const rows =
        request.headers()['x-comfy-project-id'] === EDITABLE_PROJECT.id
          ? [currentRow()]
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
    if (pathname.endsWith(workflowPath)) {
      return route.fulfill(jsonRoute(currentRow()))
    }
    if (pathname.endsWith(`${workflowPath}/content`)) {
      return route.fulfill(jsonRoute(latest))
    }
    return route.fallback()
  })

  return {
    answeredSaves,
    latestContent: () => latest.workflow_json,
    receivedSaves: () => receivedSaves,
    releaseSaves,
  }
}
