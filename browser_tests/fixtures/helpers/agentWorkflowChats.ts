import type { Page } from '@playwright/test'

import type {
  AgentMessage,
  AgentThreadSummary,
  WorkflowSidebarFileResponse,
  WorkflowListResponse
} from '@comfyorg/ingest-types'

import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { agentThreadPage } from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const SAVED_AT = '2026-09-22T10:00:00Z'
export const CLOUD_WORKFLOW_PAGE_SIZE = 100

interface CloudWorkflow {
  id: string
  name: string
  content?: ComfyWorkflowJSON
}

export class AgentWorkflowChatsMock {
  constructor(
    private readonly chats: {
      workflows: CloudWorkflow[]
      threads: AgentThreadSummary[]
      transcripts: Record<string, AgentMessage[]>
    }
  ) {}

  /** `offset` of every `/api/workflows` listing request, in order. */
  readonly workflowListOffsets: number[] = []

  async route(page: Page): Promise<void> {
    const { workflows, threads, transcripts } = this.chats
    const savedFiles: UserDataFullInfo[] = workflows.flatMap(
      ({ name, content }) =>
        content === undefined
          ? []
          : [
              {
                path: `${name}.json`,
                modified: Date.parse(SAVED_AT),
                size: JSON.stringify(content).length
              }
            ]
    )
    const listedWorkflows: WorkflowListResponse['data'] = workflows.map(
      ({ id, name }) => ({
        id,
        name,
        created_at: SAVED_AT,
        updated_at: SAVED_AT,
        created_by: 'test-user-e2e',
        latest_version: 1
      })
    )
    // Cloud's ingest pages this list by `limit`/`offset` and never sends a
    // `next_cursor`: Comfy-Org/cloud services/ingest/openapi.yaml.
    // `name` narrows the list to workflows whose name contains it.
    const cloudWorkflowPage = (url: URL): WorkflowListResponse => {
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const limit = Number(
        url.searchParams.get('limit') ?? CLOUD_WORKFLOW_PAGE_SIZE
      )
      const name = url.searchParams.get('name')
      const matching =
        name === null
          ? listedWorkflows
          : listedWorkflows.filter((workflow) => workflow.name?.includes(name))
      return {
        data: matching.slice(offset, offset + limit),
        pagination: {
          offset,
          limit,
          total: matching.length,
          has_more: offset + limit < matching.length
        }
      }
    }

    await page.route('**/api/agent/threads?*', (route) => {
      const workflowId = new URL(route.request().url()).searchParams.get(
        'workflow_id'
      )
      return route.fulfill(
        jsonRoute(
          agentThreadPage(
            workflowId === null
              ? threads
              : threads.filter((thread) => thread.workflow_id === workflowId)
          )
        )
      )
    })
    await page.route('**/api/agent/threads/*/messages', (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const threadId = new URL(route.request().url()).pathname.split('/')[4]
      return route.fulfill(jsonRoute(transcripts[threadId] ?? []))
    })
    await page.route('**/api/workflows?*', (route) => {
      const url = new URL(route.request().url())
      this.workflowListOffsets.push(Number(url.searchParams.get('offset') ?? 0))
      return route.fulfill(jsonRoute(cloudWorkflowPage(url)))
    })
    await page.route('**/api/workflows/*/sidebar-file', (route) => {
      const workflowId = decodeURIComponent(
        new URL(route.request().url()).pathname.split('/')[3]
      )
      const workflow = workflows.find(({ id }) => id === workflowId)
      if (workflow?.content === undefined)
        return route.fulfill({ status: 409, json: { error: 'out of sync' } })
      const sidebarFile: WorkflowSidebarFileResponse = {
        path: `workflows/${workflow.name}.json`,
        modified: Date.parse(SAVED_AT),
        size: JSON.stringify(workflow.content).length
      }
      return route.fulfill(jsonRoute(sidebarFile))
    })
    await page.route(
      (url) =>
        url.pathname.endsWith('/api/userdata') &&
        url.searchParams.get('dir') === 'workflows',
      (route) => route.fulfill(jsonRoute(savedFiles))
    )
    for (const { name, content } of workflows) {
      if (content === undefined) continue
      await page.route(
        (url) =>
          decodeURIComponent(url.pathname).endsWith(
            `/api/userdata/workflows/${name}.json`
          ),
        (route) =>
          route.request().method() === 'GET'
            ? route.fulfill(jsonRoute(content))
            : route.fallback()
      )
    }
  }
}
