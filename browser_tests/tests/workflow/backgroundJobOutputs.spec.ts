import { expect, mergeTests } from '@playwright/test'

import noteWorkflow from '@e2e/assets/nodes/note_nodes.json' with { type: 'json' }
import { cloudAppFixture, waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { PROJECTS_AVAILABLE } from '@e2e/fixtures/data/cloudProjects'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { mockWorkspaceUserdata } from '@e2e/fixtures/helpers/CloudWorkspaceUserdataMockHelper'
import {
  createRouteMockJob,
  JobsRouteMocker
} from '@e2e/fixtures/jobsRouteFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'
import type { WorkspaceStore } from '@e2e/types/globals'

const test = mergeTests(cloudAppFixture, webSocketFixture)

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
const BACKGROUND_GRAPH_ID = '11111111-1111-4111-8111-111111111111'

const workflowWithId = (id: string) => JSON.stringify({ ...noteWorkflow, id })

test(
  'a clean background tab receives outputs from a job that outlived a reload',
  {
    tag: '@cloud'
  },
  async ({ page, nextWebSocket }) => {
    await new CloudWorkspaceMockHelper(page).setup()
    await page.addInitScript(() => sessionStorage.setItem('clientId', 'e2e'))
    await mockWorkspaceUserdata(page, PROJECTS_AVAILABLE, {
      'workflows/background.json': workflowWithId(BACKGROUND_GRAPH_ID),
      'workflows/foreground.json': workflowWithId(
        '22222222-2222-4222-8222-222222222222'
      )
    })
    await page.goto(APP_URL)
    await waitForCloudApp(page)
    const sidebar = new WorkflowsSidebarTab(page)
    await sidebar.openSavedWorkflow('background')
    await sidebar.openSavedWorkflow('foreground')
    await expect(page.getByRole('tab', { name: 'foreground' })).toHaveAttribute(
      'aria-selected',
      'true'
    )

    await new JobsRouteMocker(page).mockJobsQueue([
      createRouteMockJob({
        id: 'job-bg',
        status: 'in_progress',
        workflow_id: BACKGROUND_GRAPH_ID
      })
    ])
    const backgroundRead = /background\.json$/
    let releaseRead!: () => void
    const readHeld = new Promise<void>((resolve) => (releaseRead = resolve))
    await page.route(backgroundRead, async (route) => {
      await readHeld
      await route.fallback()
    })
    const readStarted = page.waitForRequest(backgroundRead)
    const socket = nextWebSocket()
    await page.reload()
    const ws = await socket
    await readStarted

    const send = (type: string, data: object) =>
      ws.send(JSON.stringify({ type, data: { prompt_id: 'job-bg', ...data } }))
    send('progress_state', {
      nodes: { '1': { node_id: '1', display_node_id: '1', state: 'running' } }
    })
    send('executed', {
      node: '1',
      display_node: '1',
      output: { text: ['done'] }
    })
    releaseRead()

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window.app!.extensionManager as WorkspaceStore
            ).workflow.getWorkflowByPath('workflows/background.json')
              ?.changeTracker?.nodeOutputs?.['1']
        )
      )
      .toEqual({ text: ['done'] })
    await expect(page.getByRole('tab', { name: 'foreground' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
  }
)
