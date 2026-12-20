import type { Page, Request, Route } from '@playwright/test'
import type { ErrorResponse } from '@comfyorg/ingest-types'

import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import {
  ACTIVE_STANDARD_ANNUAL_STATUS,
  CREATOR_UPGRADE_QUOTE,
  PLAN_CHANGE_FEATURES,
  PLAN_CHANGE_SETTINGS,
  STANDARD_TO_CREATOR_PLANS,
} from '@e2e/fixtures/data/planChangeRefusal'
import { billingClient } from '@e2e/fixtures/utils/billingClient'
import { setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'

interface PlanChangeRefusalOptions {
  refusedCall: 'preview-subscribe' | 'subscribe'
  refusal: ErrorResponse
  sdkSubscribeRouteMissing?: boolean
}

interface PlanChangeRequests {
  readonly preview: Request[]
  readonly subscribe: Request[]
}

function refuse(route: Route, refusal: ErrorResponse) {
  return route.fulfill({ ...jsonRoute(refusal), status: 400 })
}

export async function setupRefusedPlanChange(
  page: Page,
  {
    refusedCall,
    refusal,
    sdkSubscribeRouteMissing = false,
  }: PlanChangeRefusalOptions,
): Promise<PlanChangeRequests> {
  const ws = workspace('personal', 'owner')
  const requests: PlanChangeRequests = { preview: [], subscribe: [] }

  await setupCloudApp(page, {
    workspace: ws,
    features: PLAN_CHANGE_FEATURES,
    billingStatus: ACTIVE_STANDARD_ANNUAL_STATUS,
    billingCapabilities: createWorkspaceBillingCapabilities(ws),
  })
  await page.route('**/api/settings', (route) =>
    route.fulfill(jsonRoute(PLAN_CHANGE_SETTINGS)),
  )
  await page.route('**/api/billing/plans', (route) =>
    route.fulfill(jsonRoute(STANDARD_TO_CREATOR_PLANS)),
  )
  await page.route('**/api/billing/preview-subscribe', (route) => {
    requests.preview.push(route.request())
    if (refusedCall === 'preview-subscribe') return refuse(route, refusal)
    return route.fulfill(jsonRoute(CREATOR_UPGRADE_QUOTE))
  })
  await page.route('**/api/billing/subscribe', (route) => {
    requests.subscribe.push(route.request())
    if (sdkSubscribeRouteMissing && billingClient(route.request()) === 'sdk') {
      return route.fulfill({ status: 404, body: '' })
    }
    return refuse(route, refusal)
  })

  return requests
}
