import { mockCloudComfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  DEFAULT_TEAM_MEMBERS,
  TEAM_MEMBER_WORKSPACE,
  TEAM_WORKSPACE,
} from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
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
  read?: (route: Route) => Promise<void>
  upload?: (route: Route) => Promise<void>
}

async function openBillingTab({
  page,
  workspace = TEAM_WORKSPACE,
  flagEnabled = true,
  statuses,
  served = {},
  read,
  upload = (route) =>
    route.fulfill(jsonRoute(bodyFor(workspace.id, 'under_review'))),
}: TaxExemptionScenario) {
  const billing = new CloudWorkspaceMockHelper(page)
  await billing.setup(DEFAULT_TEAM_MEMBERS, workspace)
  const features: RemoteConfig = {
    billing_new_ux_enabled: true,
    unified_billing_settings: true,
    tax_exemption_upload_enabled: flagEnabled,
  }
  await page.route('**/api/features', (route) =>
    route.fulfill(jsonRoute(features)),
  )
  await page.route('**/api/billing/payment-methods', (route) =>
    route.fulfill(jsonRoute([])),
  )
  const queue = [...statuses]
  const reads: string[] = []
  const uploads: string[] = []
  const uploadBytes: number[] = []
  const uploadBodies: string[] = []
  await page.route('**/api/billing/tax-exemption**', (route) => {
    if (route.request().method() === 'POST') {
      uploads.push(route.request().headers()['content-type'] ?? '')
      uploadBytes.push(route.request().postDataBuffer()?.length ?? 0)
      uploadBodies.push(
        route.request().postDataBuffer()?.toString('latin1') ?? '',
      )
      return upload(route)
    }
    reads.push(route.request().url())
    if (read) return read(route)
    const status = queue.length > 1 ? queue.shift() : queue[0]
    return route.fulfill(jsonRoute(bodyFor(workspace.id, status ?? '', served)))
  })
  const content = await billing.openPlanAndCreditsSettings('Billing')
  return {
    content,
    features,
    section: content.getByTestId('billing-tax-exemption-section'),
    reads,
    uploads,
    uploadBytes,
    uploadBodies,
  }
}

interface CertificateFile {
  name: string
  mimeType: string
  buffer: Buffer
}

const PDF: CertificateFile = {
  name: FILE_NAME,
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.7'),
}

const OVER_3_MB_PDF: CertificateFile = {
  ...PDF,
  buffer: Buffer.alloc(3_000_001, '%PDF-1.7\n'),
}

const SECOND_PDF: CertificateFile = {
  ...PDF,
  name: 'second-certificate.pdf',
  buffer: Buffer.from('%PDF-1.7 second'),
}

const PNG: CertificateFile = {
  name: 'certificate.png',
  mimeType: 'image/png',
  buffer: Buffer.from('png'),
}

const NOT_A_PDF = 'This file isn’t a PDF. Choose a PDF instead.'

async function pickFile(input: Locator, file: CertificateFile) {
  await input.setInputFiles(file)
}

async function dropFile(input: Locator, file: CertificateFile) {
  const dataTransfer = await input.page().evaluateHandle(
    ({ name, mimeType, text }) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([text], name, { type: mimeType }))
      return transfer
    },
    {
      name: file.name,
      mimeType: file.mimeType,
      text: file.buffer.toString(),
    },
  )
  await input.dispatchEvent('drop', { dataTransfer })
}

async function chooseCertificate(
  page: Page,
  action: string,
  file: CertificateFile = PDF,
) {
  await page.getByRole('button', { name: action }).click()
  const dialog = page.getByTestId('tax-exemption-upload-dialog')
  await dialog.getByTestId('tax-exemption-file-input').setInputFiles(file)
  return dialog
}

async function sendCertificate(
  page: Page,
  action: string,
  file: CertificateFile = PDF,
) {
  const dialog = await chooseCertificate(page, action, file)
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

  test('discards the selected PDF when uploads are disabled and stays closed when re-enabled', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    await page.clock.install()
    const { features, section, uploadBodies } = await openBillingTab({
      page,
      statuses: ['none'],
    })
    const dialog = await chooseCertificate(page, 'Upload certificate')
    const send = dialog.getByRole('button', { name: SEND })
    await expect(dialog.getByText(PDF.name)).toBeVisible()
    await expect(send).toBeEnabled()

    features.tax_exemption_upload_enabled = false
    await page.clock.fastForward(600_000)
    await expect(dialog).toHaveCount(0)
    await expect(section).toHaveCount(0)

    features.tax_exemption_upload_enabled = true
    await page.clock.fastForward(600_000)
    const upload = section.getByRole('button', { name: 'Upload certificate' })
    await expect(upload).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await upload.click()
    await expect(send).toBeDisabled()
    await expect(dialog.getByText(PDF.name)).toHaveCount(0)
    expect(uploadBodies).toEqual([])

    await pickFile(dialog.getByTestId('tax-exemption-file-input'), SECOND_PDF)
    await send.click()
    await expect(section).toContainText(UNDER_REVIEW)
    expect(uploadBodies).toEqual([expect.stringContaining(SECOND_PDF.name)])
    expect(uploadBodies[0]).not.toContain(PDF.name)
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
      text: 'Certificate valid from Jan 12, 2027 to Jan 11, 2028.',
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

  test('closes the dialog without retry when a failed upload reveals read-only access', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const served = { can_upload: true }
    const { section, uploads } = await openBillingTab({
      page,
      statuses: ['none'],
      served,
      upload: (route) => {
        served.can_upload = false
        return route.fulfill({ status: 503, body: '' })
      },
    })

    const dialog = await sendCertificate(page, 'Upload certificate')

    await expect(dialog).toHaveCount(0)
    await expect(
      section.getByText('Ask a workspace owner to upload one.'),
    ).toBeVisible()
    await expect(section.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    expect(uploads).toHaveLength(1)
  })

  const fileRefusals = [
    {
      status: 413,
      file: OVER_3_MB_PDF,
      message: 'This file is too large. Choose a PDF under 3 MB.',
    },
    {
      status: 415,
      file: PDF,
      message: NOT_A_PDF,
    },
    {
      status: 422,
      file: PDF,
      message:
        'We couldn’t read this PDF. It may be damaged or password protected. Try another file.',
    },
  ]
  for (const { status, file, message } of fileRefusals) {
    test(`asks for another file without a retry after HTTP ${status}`, async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      const { reads, uploadBytes } = await openBillingTab({
        page,
        statuses: ['none'],
        upload: (route) => route.fulfill({ status, body: '' }),
      })

      const dialog = await sendCertificate(page, 'Upload certificate', file)

      await expect(dialog.getByRole('alert')).toHaveText(message)
      await expect(dialog.getByRole('button', { name: SEND })).toBeDisabled()
      await expect(
        dialog.getByRole('button', { name: 'Try again' }),
      ).toHaveCount(0)
      expect(uploadBytes).toHaveLength(1)
      expect(uploadBytes[0]).toBeGreaterThan(file.buffer.length)
      expect(reads).toHaveLength(1)
    })
  }

  for (const { how, give } of [
    { how: 'picked', give: pickFile },
    { how: 'dropped', give: dropFile },
  ]) {
    test(`refuses a ${how} file that is not a PDF and sends only the PDF ${how} after it`, async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      const { uploads, uploadBodies } = await openBillingTab({
        page,
        statuses: ['none'],
      })
      await page.getByRole('button', { name: 'Upload certificate' }).click()
      const dialog = page.getByTestId('tax-exemption-upload-dialog')
      const input = dialog.getByTestId('tax-exemption-file-input')
      const send = dialog.getByRole('button', { name: SEND })

      const expectRefused = async () => {
        await expect(dialog.getByRole('alert')).toHaveText(NOT_A_PDF)
        await expect(dialog.getByText(PDF.name)).toHaveCount(0)
        await expect(send).toBeDisabled()
        await expect(
          dialog.getByRole('button', { name: 'Try again' }),
        ).toHaveCount(0)
        expect(uploads).toEqual([])
      }

      await test.step('a PNG chosen first is refused', async () => {
        await give(input, PNG)
        await expectRefused()
      })

      await test.step('a PNG replacing a PDF clears the PDF', async () => {
        await give(input, PDF)
        await expect(dialog.getByText(PDF.name)).toBeVisible()
        await expect(dialog.getByRole('alert')).toHaveCount(0)
        await expect(send).toBeEnabled()
        await give(input, PNG)
        await expectRefused()
      })

      await test.step('only the next PDF is sent', async () => {
        await give(input, SECOND_PDF)
        await expect(dialog.getByRole('alert')).toHaveCount(0)
        await send.click()
        await expect(dialog).toHaveCount(0)
        expect(uploadBodies).toEqual([expect.stringContaining(SECOND_PDF.name)])
        expect(uploadBodies[0]).not.toContain(PDF.name)
      })
    })
  }

  for (const { name, file } of [
    { name: 'the sent file', file: PDF },
    { name: 'another tab’s file', file: SECOND_PDF },
  ]) {
    test(`says a certificate is under review, without claiming receipt, when the upload response is lost and ${name} is on record`, async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      const { section, reads, uploads } = await openBillingTab({
        page,
        statuses: ['none', 'under_review'],
        upload: (route) => route.abort('connectionreset'),
      })

      const dialog = await sendCertificate(page, 'Upload certificate', file)

      await expect(dialog).toHaveCount(0)
      const toasts = page.getByTestId('toast')
      await expect(
        toasts.getByText('A certificate is already under review.', {
          exact: false,
        }),
      ).toBeVisible()
      await expect(
        toasts.getByText('We received your certificate.', { exact: false }),
      ).toHaveCount(0)
      await expect(section).toContainText(FILE_NAME)
      await expect(section).toContainText(UNDER_REVIEW)
      expect(reads).toHaveLength(2)
      expect(uploads).toHaveLength(1)
    })
  }

  const readFailures: {
    name: string
    read: (route: Route) => Promise<void>
  }[] = [
    {
      name: 'HTTP 500',
      read: (route) => route.fulfill({ status: 500, body: '' }),
    },
    { name: 'no response', read: (route) => route.abort('failed') },
    {
      name: 'a body for another workspace',
      read: (route) =>
        route.fulfill(jsonRoute(bodyFor('ws-someone-else', 'none'))),
    },
  ]
  for (const { name, read } of readFailures) {
    test(`hides the section when the status read fails with ${name}`, async ({
      comfyPage,
    }) => {
      const { content, section, reads } = await openBillingTab({
        page: comfyPage.page,
        statuses: ['none'],
        read,
      })

      await expect(content.getByTestId('billing-plan-section')).toBeVisible()
      await expect.poll(() => reads.length).toBeGreaterThan(0)
      await expect(section).toHaveCount(0)
    })
  }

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
