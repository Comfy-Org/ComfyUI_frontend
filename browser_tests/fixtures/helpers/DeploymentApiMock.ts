import type { Page, Request, Response, Route } from '@playwright/test'
import type {
  DeploymentCompatibilityRequest,
  PromptErrorResponse,
  PromptResponse,
  ReleaseUnsupportedPacks,
  StartWorkspaceDeploymentResult,
  WorkspaceDeploymentList
} from '@comfyorg/ingest-types'
import {
  zDeploymentCompatibilityRequest,
  zPickWorkspaceDeploymentRequest
} from '@comfyorg/ingest-types/zod'

import {
  compatibilityFor,
  runsMissingPack
} from '@e2e/fixtures/data/deploymentListing'
import { MISSING_PACK_NODE_DEFS } from '@e2e/fixtures/data/missingPackNodes'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

interface PickCall {
  method: 'PUT' | 'DELETE'
  deploymentId: string | null
}

interface RunRefusal {
  status: number
  body: PromptErrorResponse
}

const ACCEPTED_RUN = {
  prompt_id: 'qa-prompt',
  number: 1,
  node_errors: {}
} satisfies PromptResponse

const NO_UNSUPPORTED_PACKS = {
  release_id: null,
  packs: []
} satisfies ReleaseUnsupportedPacks

function isListing(url: URL): boolean {
  return /\/api\/workspaces\/[^/]+\/deployments$/.test(url.pathname)
}

function isPick(url: URL): boolean {
  return /\/api\/workspaces\/[^/]+\/deployment$/.test(url.pathname)
}

function isStart(url: URL): boolean {
  return /\/api\/workspaces\/[^/]+\/deployments\/[^/]+\/start$/.test(
    url.pathname
  )
}

export class DeploymentApiMock {
  public readonly listingReads: URL[] = []
  public readonly picks: PickCall[] = []
  public readonly starts: string[] = []
  public readonly compatibilityChecks: DeploymentCompatibilityRequest[] = []
  public readonly runs: Request[] = []
  private runRefusal: RunRefusal | undefined
  private checksBeforeLastPick = 0

  constructor(
    private readonly page: Page,
    private listing: WorkspaceDeploymentList
  ) {}

  async install(): Promise<void> {
    await this.page.route(isListing, (route) => this.answerListing(route))
    await this.page.route(isPick, (route) => this.answerPick(route))
    await this.page.route(isStart, (route) => this.answerStart(route))
    await this.page.route(
      '**/api/workspaces/*/deployments/compatibility',
      (route) => this.answerCompatibility(route)
    )
    await this.page.route('**/api/release/unsupported-packs', (route) =>
      route.fulfill(jsonRoute(NO_UNSUPPORTED_PACKS))
    )
    await this.page.route('**/api/object_info', (route) =>
      this.answerNodeCatalogue(route)
    )
    await this.page.route('**/api/prompt', (route) => this.answerRun(route))
  }

  serveListing(listing: WorkspaceDeploymentList): void {
    this.listing = listing
  }

  refuseRunsWith(status: number, body: PromptErrorResponse): void {
    this.runRefusal = { status, body }
  }

  compatibilityChecksSincePick(): DeploymentCompatibilityRequest[] {
    return this.compatibilityChecks.slice(this.checksBeforeLastPick)
  }

  nextListingRead(): Promise<Response> {
    return this.page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        isListing(new URL(response.url()))
    )
  }

  private answerListing(route: Route): Promise<void> {
    if (route.request().method() !== 'GET') return route.fallback()
    this.listingReads.push(new URL(route.request().url()))
    return route.fulfill(jsonRoute(this.listing))
  }

  private answerPick(route: Route): Promise<void> {
    const method = route.request().method()
    if (method === 'PUT') {
      const { deployment_id: deploymentId } =
        zPickWorkspaceDeploymentRequest.parse(route.request().postDataJSON())
      this.picks.push({ method, deploymentId })
      this.checksBeforeLastPick = this.compatibilityChecks.length
      this.listing = {
        ...this.listing,
        picked_deployment_id: deploymentId,
        pick_source: 'browser'
      }
      return route.fulfill({ status: 204 })
    }
    if (method === 'DELETE') {
      this.picks.push({ method, deploymentId: null })
      this.checksBeforeLastPick = this.compatibilityChecks.length
      this.listing = {
        ...this.listing,
        picked_deployment_id: undefined,
        pick_source: 'browser'
      }
      return route.fulfill({ status: 204 })
    }
    return route.fallback()
  }

  private answerStart(route: Route): Promise<void> {
    if (route.request().method() !== 'POST') return route.fallback()
    const deploymentId = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    )
    this.starts.push(deploymentId)
    this.listing = {
      ...this.listing,
      items: this.listing.items.map((deployment) =>
        deployment.deployment_id === deploymentId
          ? { ...deployment, status: 'starting', can_start: false }
          : deployment
      )
    }
    return route.fulfill({
      ...jsonRoute({
        deployment_id: deploymentId,
        status: 'queued'
      } satisfies StartWorkspaceDeploymentResult),
      status: 202
    })
  }

  private answerCompatibility(route: Route): Promise<void> {
    if (route.request().method() !== 'POST') return route.fallback()
    const request = zDeploymentCompatibilityRequest.parse(
      route.request().postDataJSON()
    )
    this.compatibilityChecks.push(request)
    return route.fulfill(
      jsonRoute(compatibilityFor(request, this.listing.items))
    )
  }

  private async answerNodeCatalogue(route: Route): Promise<void> {
    if (
      route.request().method() !== 'GET' ||
      !runsMissingPack(this.listing.picked_deployment_id)
    )
      return route.fallback()
    const response = await route.fetch()
    const catalogue: Record<string, unknown> = await response.json()
    await route.fulfill({
      response,
      json: { ...catalogue, ...MISSING_PACK_NODE_DEFS }
    })
  }

  private answerRun(route: Route): Promise<void> {
    if (route.request().method() !== 'POST') return route.fallback()
    this.runs.push(route.request())
    if (this.runRefusal)
      return route.fulfill({
        ...jsonRoute(this.runRefusal.body),
        status: this.runRefusal.status
      })
    return route.fulfill(jsonRoute(ACCEPTED_RUN))
  }
}
