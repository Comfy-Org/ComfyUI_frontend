import { mockCloudComfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  DEFAULT_TEAM_MEMBERS,
  TEAM_MEMBER_WORKSPACE,
  TEAM_WORKSPACE,
} from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import type { WorkspaceWithRole } from '@/platform/workspace/api/workspaceApi'

const FILE_NAME = 'CA-exemption-certificate.pdf'
const SEND = 'Send for review'
const UNDER_REVIEW =
  'Sent Jan 5, 2027. Your current tax stays in place until we approve it.'

const UPLOADABLE = new Set(['none', 'needs_changes', 'expired'])

function bodyFor(
  workspaceId: string,
  status: string,
  served: Record<string, unknown> = {},
) {
  const base = {
    workspace_id: workspaceId,
    can_upload: UPLOADABLE.has(status),
    ...served,
  }
  const certificate = { ...base, file_name: FILE_NAME }
  switch (status) {
    case 'under_review':
      return { ...certificate, status, submitted_at: '2027-01-05T17:00:00Z' }
    case 'needs_changes':
      return {
        ...certificate,
        status,
        reason: 'We need a signed copy of this certificate.',
      }
    case 'approved':
      return {
        ...certificate,
        status,
        effective_from: '2027-01-12',
        effective_to: '2028-01-11',
      }
    case 'expired':
      return { ...certificate, status, effective_to: '2028-01-11' }
    case 'declined':
      return { ...certificate, status }
    default:
      return { ...base, status }
  }
}

interface TaxExemptionScenario {
  page: Page
  workspace?: WorkspaceWithRole
  flagEnabled?: boolean
  statuses: string[]
  served?: Record<string, unknown>
  upload?: (route: Route) => Promise<void>
}

async function openBillingTab({
  page,
  workspace = TEAM_WORKSPACE,
  flagEnabled = true,
  statuses,
  served = {},
  upload = (route) =>
    route.fulfill(jsonRoute(bodyFor(workspace.id, 'under_review'))),
}: TaxExemptionScenario) {
  const billing = new CloudWorkspaceMockHelper(page)
  await billing.setup(DEFAULT_TEAM_MEMBERS, workspace)
  await page.route('**/api/features', (route) =>
    route.fulfill(
      jsonRoute({
        billing_new_ux_enabled: true,
        unified_billing_settings: true,
        tax_exemption_upload_enabled: flagEnabled,
      }),
    ),
  )
  await page.route('**/api/billing/payment-methods', (route) =>
    route.fulfill(jsonRoute([])),
  )
  const queue = [...statuses]
  const reads: string[] = []
  const uploads: string[] = []
  await page.route('**/api/billing/tax-exemption**', (route) => {
    if (route.request().method() === 'POST') {
      uploads.push(route.request().headers()['content-type'] ?? '')
      return upload(route)
    }
    reads.push(route.request().url())
    const status = queue.length > 1 ? queue.shift() : queue[0]
    return route.fulfill(jsonRoute(bodyFor(workspace.id, status ?? '', served)))
  })
  const content = await billing.openPlanAndCreditsSettings('Billing')
  return {
    content,
    section: content.getByTestId('billing-tax-exemption-section'),
    reads,
    uploads,
  }
}

async function chooseCertificate(page: Page, action: string) {
  await page.getByRole('button', { name: action }).click()
  const dialog = page.getByTestId('tax-exemption-upload-dialog')
  await dialog.getByTestId('tax-exemption-file-input').setInputFiles({
    name: FILE_NAME,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7'),
  })
  return dialog
}

async function sendCertificate(page: Page, action: string) {
  const dialog = await chooseCertificate(page, action)
  await dialog.getByRole('button', { name: SEND }).click()
  return dialog
}

test.describe('Tax exemption certificate', { tag: '@cloud' }, () => {
  test.beforeEach(() => test.setTimeout(60_000))

  test('reads nothing and shows no section while the flag is off', async ({
    comfyPage,
  }) => {
    const { content, section, reads } = await openBillingTab({
      page: comfyPage.page,
      flagEnabled: false,
      statuses: ['none'],
    })

    await expect(content.getByTestId('billing-plan-section')).toBeVisible()
    await expect(section).toHaveCount(0)
    expect(reads).toEqual([])
  })

  const states = [
    {
      status: 'none',
      text: 'Have a tax exemption certificate? Upload it and our finance team will review it.',
      action: 'Upload certificate',
    },
    { status: 'under_review', text: UNDER_REVIEW, action: null },
    {
      status: 'needs_changes',
      text: 'We need a signed copy of this certificate. Upload a new version to keep going.',
      action: 'Upload new version',
    },
    {
      status: 'declined',
      text: 'We couldn’t accept this certificate, so tax still applies. Contact support if you have questions.',
      action: 'Contact support',
    },
    {
      status: 'approved',
      text: 'No tax on covered purchases from Jan 12, 2027 to Jan 11, 2028.',
      action: null,
    },
    {
      status: 'expired',
      text: 'This certificate expired on Jan 11, 2028, so tax applies again. Upload a new certificate to renew it.',
      action: 'Upload new certificate',
    },
  ]
  for (const { status, text, action } of states) {
    test(`shows the served ${status} state to a billing manager`, async ({
      comfyPage,
    }) => {
      const { section, reads } = await openBillingTab({
        page: comfyPage.page,
        statuses: [status],
      })

      await expect(section).toContainText(text)
      expect(reads[0]).toContain(`workspace_id=${TEAM_WORKSPACE.id}`)
      await expect(section.getByRole('button')).toHaveCount(action ? 1 : 0)
      if (action)
        await expect(
          section.getByRole('button', { name: action }),
        ).toBeVisible()
    })
  }

  test('hides the section when the server answers not_eligible', async ({
    comfyPage,
  }) => {
    const { content, section, reads } = await openBillingTab({
      page: comfyPage.page,
      statuses: ['not_eligible'],
    })

    await expect(content.getByTestId('billing-plan-section')).toBeVisible()
    await expect.poll(() => reads.length).toBeGreaterThan(0)
    await expect(section).toHaveCount(0)
  })

  test('shows a member the section read-only when the server answers can_upload false', async ({
    comfyPage,
  }) => {
    const { section } = await openBillingTab({
      page: comfyPage.page,
      workspace: TEAM_MEMBER_WORKSPACE,
      statuses: ['expired'],
      served: { can_upload: false },
    })

    await expect(section).toContainText(
      'This certificate expired on Jan 11, 2028, so tax applies again.',
    )
    await expect(section).not.toContainText('Upload a new certificate')
    await expect(
      section.getByRole('button', { name: 'Upload new certificate' }),
    ).toHaveCount(0)
  })

  test('uploads a PDF and shows that it was received and is under review', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const { section, uploads } = await openBillingTab({
      page,
      statuses: ['none'],
    })

    const dialog = await sendCertificate(page, 'Upload certificate')

    await expect(dialog).toHaveCount(0)
    await expect(
      page.getByTestId('toast').getByText('We received your certificate.', {
        exact: false,
      }),
    ).toBeVisible()
    await expect(section).toContainText(UNDER_REVIEW)
    expect(uploads).toEqual([expect.stringContaining('multipart/form-data')])
  })

  for (const status of [409, 403]) {
    test(`re-reads the review state after HTTP ${status} before offering another upload`, async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      const { section, reads } = await openBillingTab({
        page,
        statuses: ['none', 'under_review'],
        upload: (route) => route.fulfill({ status, body: '' }),
      })

      const dialog = await sendCertificate(page, 'Upload certificate')

      await expect(dialog).toHaveCount(0)
      await expect(section).toContainText(UNDER_REVIEW)
      await expect(section.getByRole('button')).toHaveCount(0)
      expect(reads).toHaveLength(2)
    })
  }

  for (const legalName of ['Comfy Studios, Inc.', undefined]) {
    test(`shows the legal name row only when the server sends one (${legalName ?? 'absent'})`, async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      await openBillingTab({
        page,
        statuses: ['none'],
        served: { legal_name: legalName },
      })

      const dialog = await chooseCertificate(page, 'Upload certificate')

      await expect(dialog.getByText('Billing account')).toBeVisible()
      await expect(dialog.getByText(TEAM_WORKSPACE.name)).toBeVisible()
      await expect(dialog.getByText('Legal name')).toHaveCount(
        legalName ? 1 : 0,
      )
      if (legalName) await expect(dialog.getByText(legalName)).toBeVisible()
    })
  }

  test('shows a failed upload and retries it', async ({ comfyPage }) => {
    const { page } = comfyPage
    let attempts = 0
    const { section } = await openBillingTab({
      page,
      statuses: ['needs_changes'],
      upload: (route) =>
        ++attempts === 1
          ? route.fulfill({ status: 503, body: '' })
          : route.fulfill(
              jsonRoute(bodyFor(TEAM_WORKSPACE.id, 'under_review')),
            ),
    })

    const dialog = await sendCertificate(page, 'Upload new version')

    await expect(dialog.getByRole('alert')).toHaveText(
      'The upload didn’t finish. Check your connection and try again.',
    )
    await dialog.getByRole('button', { name: 'Try again' }).click()

    await expect(dialog).toHaveCount(0)
    await expect(section).toContainText(UNDER_REVIEW)
    expect(attempts).toBe(2)
  })

  test('fits the section and dialog on a 390 px screen', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const { section } = await openBillingTab({ page, statuses: ['expired'] })
    await page.setViewportSize({ width: 390, height: 844 })

    const action = section.getByRole('button', {
      name: 'Upload new certificate',
    })
    await expect(action).toBeVisible()
    const [actionBox, sectionBox] = await Promise.all(
      [action, section].map((locator) => locator.boundingBox()),
    )
    expect((actionBox?.x ?? 0) + (actionBox?.width ?? 0)).toBeLessThanOrEqual(
      (sectionBox?.x ?? 0) + (sectionBox?.width ?? 0),
    )

    await action.click()
    const dialog = page.getByTestId('tax-exemption-upload-dialog')
    await expect(dialog.getByRole('button', { name: SEND })).toBeInViewport()
  })
})
