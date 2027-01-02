import type { StatusWsMessage } from '@comfyorg/api-client/executionTypes'
import type {
  Asset,
  AssetDownloadResponse,
  AssetLineageResponse,
  CreateLineageTraceExportData,
  ListAssetsResponse,
} from '@comfyorg/ingest-types'
import { AssetsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import {
  EXPORT_COMPLETED,
  EXPORT_DOWNLOAD,
  EXPORT_FILE_NAME,
  EXPORT_LIMIT_REACHED,
  EXPORT_RUNNING,
  EXPORT_STARTED,
  GENERATED_FILE,
  GENERATED_FILE_JOB,
  GENERATED_FILE_JOB_ROW,
  GENERATED_FILE_LINEAGE,
  HISTORY_UNAVAILABLE,
  OTHER_RUN_FILE,
  SECOND_OUTPUT,
  SOURCE_FILE,
  SOURCE_FILE_LINEAGE,
} from '@e2e/fixtures/data/assetLineage'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { JobsRouteMocker } from '@e2e/fixtures/jobsRouteFixture'
import { TestIds } from '@e2e/fixtures/selectors'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { transparentPng } from '@e2e/fixtures/utils/viewFileMocks'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'
import type { Page, Route } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

const FILES: Asset[] = [GENERATED_FILE, SOURCE_FILE]
const FILES_OF_TWO_OUTPUT_RUN: Asset[] = [...FILES, SECOND_OUTPUT]

const REST_OF_FULL_EXPORT: Asset[] = Array.from({ length: 49 }, (_, n) => ({
  ...SECOND_OUTPUT,
  id: `7c1f1c52-3b0e-4c39-9b8e-1d5f3f1f7a${String(n).padStart(2, '0')}`,
  name: `harbor-${n}.png`,
}))

const LINEAGES: AssetLineageResponse[] = [
  GENERATED_FILE_LINEAGE,
  SOURCE_FILE_LINEAGE,
]

function listFiles(files: Asset[], route: Route) {
  const wanted =
    new URL(route.request().url()).searchParams.get('tags_any')?.split(',') ??
    []
  const assets = files.filter(({ tags = [] }) =>
    tags.some((tag) => wanted.includes(tag)),
  )
  const body: ListAssetsResponse = {
    assets,
    total: assets.length,
    has_more: false,
  }
  return route.fulfill(jsonRoute(body))
}

export class AssetLineageHelper {
  public readonly lineageRequests: string[] = []
  public readonly exportRequests: CreateLineageTraceExportData['body'][] = []
  public readonly taskPolls: string[] = []

  constructor(private readonly page: Page) {}

  async boot({ lineagePanelEnabled }: { lineagePanelEnabled: boolean }) {
    await setupCloudApp(this.page, {
      workspace: workspace('personal', 'owner'),
      features: { lineage_panel_enabled: lineagePanelEnabled },
    })
    await this.mockFiles()
  }

  /** Answers the flag as true only to requests that name the selected workspace. */
  async enableForSelectedWorkspaceOnly() {
    await this.page.route('**/api/features', async (route) => {
      const workspaceId = await route
        .request()
        .headerValue('x-comfy-workspace-id')
      const features: RemoteConfig = {
        lineage_panel_enabled:
          workspaceId === workspace('personal', 'owner').id,
      }
      await route.fulfill(jsonRoute(features))
    })
  }

  async enableAssetManagement() {
    await new FeatureFlagHelper(this.page).seedServerFlags({
      asset_management: true,
    })
  }

  /** Resolves on the blueprint read, which startup sends only once its URL actions are done. */
  async waitForStartup(): Promise<void> {
    await this.page.waitForResponse('**/api/global_subgraphs', {
      timeout: 45_000,
    })
  }

  /** Lists a second output of the run that made the generated file. */
  async addSecondOutput() {
    await this.page.route('**/api/assets?**', (route) =>
      listFiles(FILES_OF_TWO_OUTPUT_RUN, route),
    )
  }

  async addOtherRun() {
    await this.page.route('**/api/assets?**', (route) =>
      listFiles([...FILES, OTHER_RUN_FILE], route),
    )
  }

  /** Lists one run of exactly as many files as an export takes, and one more file. */
  async addFullExportAndOtherRun() {
    await this.page.route('**/api/assets?**', (route) =>
      listFiles([...FILES, ...REST_OF_FULL_EXPORT, OTHER_RUN_FILE], route),
    )
  }

  /** Accepts every export as its own task and never finishes one. */
  async keepExportsRunning() {
    await this.page.route('**/api/assets/lineage/export', (route) => {
      this.exportRequests.push(route.request().postDataJSON())
      const started: AssetDownloadResponse = {
        ...EXPORT_STARTED,
        task_id: crypto.randomUUID(),
      }
      return route.fulfill({ ...jsonRoute(started), status: 202 })
    })
    await this.page.route('**/api/tasks/*', (route) =>
      route.fulfill(jsonRoute(EXPORT_RUNNING)),
    )
  }

  async openAssetsTab(): Promise<AssetsSidebarTab> {
    const started = this.waitForStartup()
    await this.page.goto(APP_URL)
    await started
    const assetsTab = new AssetsSidebarTab(this.page)
    await assetsTab.open()
    return assetsTab
  }

  async selectGeneratedFile(): Promise<AssetsSidebarTab> {
    const assetsTab = await this.openAssetsTab()
    await assetsTab.getAssetCardByName('harbor-final').click()
    return assetsTab
  }

  async openGeneratedFile() {
    const assetsTab = await this.openAssetsTab()
    await assetsTab.getAssetCardByName('harbor-final').dblclick()
  }

  async openGeneratedFileFromJobHistory() {
    await this.page.route('**/api/settings', (route) =>
      route.fulfill(jsonRoute({ 'Comfy.Queue.QPOV2': true })),
    )
    await new JobsRouteMocker(this.page).mockJobsScenario({
      history: [GENERATED_FILE_JOB_ROW],
      queue: [],
    })
    await this.page.routeWebSocket(/\/ws/, (socket) => {
      const status: StatusWsMessage = {
        status: { exec_info: { queue_remaining: 0 } },
      }
      socket.send(JSON.stringify({ type: 'status', data: status }))
    })
    const started = this.waitForStartup()
    await this.page.goto(APP_URL)
    await started
    await this.page
      .getByTestId(TestIds.sidebar.toolbar)
      .getByRole('button', { name: 'Job History', exact: true })
      .click()
    await this.page
      .getByTestId(TestIds.queue.jobAssetsList)
      .locator(`[data-job-id="${GENERATED_FILE_JOB_ROW.id}"]`)
      .click({ button: 'right' })
    await this.page
      .getByRole('menuitem', { name: 'How it was made', exact: true })
      .click()
  }

  async failHistoryOnce() {
    await this.page.route(
      `**/api/assets/${GENERATED_FILE.id}/lineage`,
      (route) =>
        route.fulfill({ ...jsonRoute(HISTORY_UNAVAILABLE), status: 500 }),
      { times: 1 },
    )
  }

  async mockExport() {
    await this.page.route('**/api/assets/lineage/export', (route) => {
      this.exportRequests.push(route.request().postDataJSON())
      return route.fulfill({ ...jsonRoute(EXPORT_STARTED), status: 202 })
    })
    await this.page.route(`**/api/tasks/${EXPORT_STARTED.task_id}`, (route) => {
      const task =
        this.taskPolls.length === 0 ? EXPORT_RUNNING : EXPORT_COMPLETED
      this.taskPolls.push(task.status)
      return route.fulfill(jsonRoute(task))
    })
    await this.page.route('**/api/assets/exports/*', (route) =>
      route.fulfill(jsonRoute(EXPORT_DOWNLOAD)),
    )
    await this.page.route(EXPORT_DOWNLOAD.url, (route) =>
      route.fulfill({
        contentType: 'application/zip',
        headers: {
          'Content-Disposition': `attachment; filename="${EXPORT_FILE_NAME}"`,
        },
        body: 'PK',
      }),
    )
  }

  async refuseExportFor(retryAfterSeconds: number) {
    await this.page.route('**/api/assets/lineage/export', (route) =>
      route.fulfill({
        ...jsonRoute(EXPORT_LIMIT_REACHED),
        status: 429,
        headers: { 'Retry-After': String(retryAfterSeconds) },
      }),
    )
  }

  /** Holds back the workflow of the generated file until the returned function is called. */
  async holdWorkflow(): Promise<() => void> {
    let release = () => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    await this.page.route(
      `**/api/jobs/${GENERATED_FILE_JOB.id}`,
      async (route) => {
        await released
        await route.fallback()
      },
    )
    return release
  }

  private async mockFiles() {
    await this.page.route('**/api/assets?**', (route) =>
      listFiles(FILES, route),
    )
    for (const file of FILES) {
      await this.page.route(`**/api/assets/${file.id}`, (route) =>
        route.fulfill(jsonRoute(file)),
      )
      await this.page.route(`**/api/assets/${file.id}/content**`, (route) =>
        route.fulfill({ contentType: 'image/png', body: transparentPng }),
      )
    }
    await this.page.route('**/api/assets/*/lineage', (route) => {
      const { pathname } = new URL(route.request().url())
      this.lineageRequests.push(pathname)
      const lineage = LINEAGES.find(({ asset }) => pathname.includes(asset.id))
      return route.fulfill(lineage ? jsonRoute(lineage) : { status: 404 })
    })
    await this.page.route('**/api/view**', (route) =>
      route.fulfill({ contentType: 'image/png', body: transparentPng }),
    )
    await this.page.route(`**/api/jobs/${GENERATED_FILE_JOB.id}`, (route) =>
      route.fulfill(jsonRoute(GENERATED_FILE_JOB)),
    )
  }
}
