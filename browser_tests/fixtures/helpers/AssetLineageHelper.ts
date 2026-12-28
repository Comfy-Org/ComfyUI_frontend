import type {
  Asset,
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
  GENERATED_FILE_LINEAGE,
  HISTORY_UNAVAILABLE,
  SECOND_OUTPUT,
  SOURCE_FILE,
  SOURCE_FILE_LINEAGE,
} from '@e2e/fixtures/data/assetLineage'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { transparentPng } from '@e2e/fixtures/utils/viewFileMocks'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'
import type { Page, Route } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

const FILES: Asset[] = [GENERATED_FILE, SOURCE_FILE]
const FILES_OF_TWO_OUTPUT_RUN: Asset[] = [...FILES, SECOND_OUTPUT]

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
