import { useTelemetry } from '@comfyorg/telemetry'
import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import { canManageBillingFact } from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import {
  FIXTURE_FILE_NAME,
  FIXTURE_NEEDS_CHANGES_REASON,
  FIXTURE_WORKSPACE_ID,
  fixtureTaxExemptionPort,
  taxExemptionBodies
} from '@/platform/billing/taxExemption/__fixtures__/taxExemptionFixtures'
import type {
  TaxExemptionPort,
  TaxExemptionStatus
} from '@/platform/billing/taxExemption/taxExemptionPort'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import TaxExemptionSection from './TaxExemptionSection.vue'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages }
})

const SECTION_TITLE = 'Tax exemptions'
const SEND = 'Send for review'
const RECEIVED =
  'We received your certificate. We’ll review it and update its status here.'
const CONNECTION_FAILED =
  'The upload didn’t finish. Check your connection and try again.'
const PDF = new File(['%PDF-1.7'], 'certificate.pdf', {
  type: 'application/pdf'
})

function setFlag(enabled: boolean) {
  vi.mocked(useFeatureFlags().flags).taxExemptionUploadEnabled = enabled
}

function setActiveWorkspace(id: string) {
  const store: ReturnType<typeof useTeamWorkspaceStore> & {
    activeWorkspaceId: string | null
  } = useTeamWorkspaceStore()
  store.activeWorkspaceId = id
}

function setCanManageBilling(granted: boolean) {
  useBillingCapabilities().canManageBilling = canManageBillingFact(granted)
}

function renderSection(port: TaxExemptionPort) {
  const read = vi.spyOn(port, 'read')
  const upload = vi.spyOn(port, 'upload')
  render(TaxExemptionSection, {
    props: { port },
    global: { plugins: [i18n] }
  })
  return { read, upload }
}

async function chooseCertificate(file: File = PDF) {
  const input = await screen.findByTestId('tax-exemption-file-input')
  await userEvent.upload(input, file)
}

describe('TaxExemptionSection', () => {
  beforeEach(() => {
    setActiveWorkspace(FIXTURE_WORKSPACE_ID)
    setFlag(true)
    setCanManageBilling(true)
  })

  it.for<{
    status: TaxExemptionStatus
    text: string
    action: string | null
  }>([
    {
      status: 'none',
      text: 'Have a tax exemption certificate? Upload it and our finance team will review it.',
      action: 'Upload certificate'
    },
    {
      status: 'under_review',
      text: 'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
      action: null
    },
    {
      status: 'needs_changes',
      text: `${FIXTURE_NEEDS_CHANGES_REASON} Upload a new version to keep going.`,
      action: 'Upload new version'
    },
    {
      status: 'declined',
      text: 'We couldn’t accept this certificate, so tax still applies. Contact support if you have questions.',
      action: 'Contact support'
    },
    {
      status: 'approved',
      text: 'No tax on covered purchases from Jan 12, 2027 to Jan 11, 2028.',
      action: null
    },
    {
      status: 'expired',
      text: 'This certificate expired on Jan 11, 2028, so tax applies again. Upload a new certificate to renew it.',
      action: 'Upload new certificate'
    }
  ])(
    'renders the served $status state for a billing manager',
    async ({ status, text, action }) => {
      renderSection(fixtureTaxExemptionPort(status))

      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.getByText(SECTION_TITLE)).toBeInTheDocument()
      expect(
        screen.queryAllByRole('button').map((b) => b.textContent.trim())
      ).toEqual(action ? [action] : [])
      if (status !== 'none')
        expect(screen.getByText(FIXTURE_FILE_NAME)).toBeInTheDocument()
    }
  )

  it.for<{ status: TaxExemptionStatus; text: string }>([
    {
      status: 'none',
      text: 'Have a tax exemption certificate? Upload it and our finance team will review it.'
    },
    { status: 'needs_changes', text: FIXTURE_NEEDS_CHANGES_REASON },
    {
      status: 'expired',
      text: 'This certificate expired on Jan 11, 2028, so tax applies again.'
    }
  ])(
    'shows the $status state read-only, without asking for an upload, to a user without billing permission',
    async ({ status, text }) => {
      setCanManageBilling(false)
      renderSection(fixtureTaxExemptionPort(status))

      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    }
  )

  it('reads nothing and renders nothing with tax_exemption_upload_enabled off', async () => {
    setFlag(false)
    const { read } = renderSection(fixtureTaxExemptionPort('none'))

    await Promise.resolve()
    expect(read).not.toHaveBeenCalled()
    expect(screen.queryByText(SECTION_TITLE)).not.toBeInTheDocument()
  })

  it('stays hidden when the review state cannot be read', async () => {
    const { read } = renderSection(fixtureTaxExemptionPort('unavailable'))

    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    expect(screen.queryByText(SECTION_TITLE)).not.toBeInTheDocument()
  })

  it('reports the viewed state once, with no file name', async () => {
    renderSection(fixtureTaxExemptionPort('approved'))

    await screen.findByText(SECTION_TITLE)
    expect(
      useTelemetry()?.trackTaxExemptionViewed
    ).toHaveBeenCalledExactlyOnceWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
      status: 'approved'
    })
  })

  it('sends a PDF for review and shows that it was received and is under review', async () => {
    const { upload } = renderSection(fixtureTaxExemptionPort('none'))

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' })
    )
    expect(screen.getByRole('button', { name: SEND })).toBeDisabled()
    await chooseCertificate()
    await userEvent.click(screen.getByRole('button', { name: SEND }))

    expect(
      await screen.findByText(
        'Sent Jan 5, 2027. Your current tax stays in place until we approve it.'
      )
    ).toBeInTheDocument()
    expect(upload).toHaveBeenCalledWith(FIXTURE_WORKSPACE_ID, PDF)
    expect(useToast().toasts.map((toast) => toast.title)).toContain(RECEIVED)
    expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull()
    expect(useTelemetry()?.trackTaxExemptionUploadOpened).toHaveBeenCalledWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
      status: 'none'
    })
    expect(useTelemetry()?.trackTaxExemptionSubmitted).toHaveBeenCalledWith({
      workspace_id: FIXTURE_WORKSPACE_ID
    })
  })

  it('ignores a file that is not a PDF', async () => {
    renderSection(fixtureTaxExemptionPort('none'))

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' })
    )
    await userEvent.upload(
      await screen.findByTestId('tax-exemption-file-input'),
      new File(['x'], 'photo.png', { type: 'image/png' }),
      { applyAccept: false }
    )

    expect(screen.getByRole('button', { name: SEND })).toBeDisabled()
  })

  it('shows a failed upload and sends the same file again on Try again', async () => {
    const port = fixtureTaxExemptionPort('needs_changes')
    const upload = vi
      .spyOn(port, 'upload')
      .mockResolvedValueOnce({ kind: 'failed', reason: 'server_error' })
    renderSection(port)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload new version' })
    )
    await chooseCertificate()
    await userEvent.click(screen.getByRole('button', { name: SEND }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      CONNECTION_FAILED
    )
    expect(screen.getByRole('button', { name: SEND })).toBeDisabled()
    expect(useTelemetry()?.trackTaxExemptionUploadFailed).toHaveBeenCalledWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
      reason: 'server_error'
    })

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(
      await screen.findByText(
        'Sent Jan 5, 2027. Your current tax stays in place until we approve it.'
      )
    ).toBeInTheDocument()
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload).toHaveBeenLastCalledWith(FIXTURE_WORKSPACE_ID, PDF)
  })

  it('tells the user to choose another file when the server refuses it', async () => {
    renderSection(
      fixtureTaxExemptionPort('expired', { status: 415, body: null })
    )

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload new certificate' })
    )
    await chooseCertificate()
    await userEvent.click(screen.getByRole('button', { name: SEND }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We couldn’t accept this file. Choose a PDF certificate and try again.'
    )
    expect(
      screen.getByText(
        'This certificate expired on Jan 11, 2028, so tax applies again. Upload a new certificate to renew it.'
      )
    ).toBeInTheDocument()
  })

  it('shows the description copy from the ticket in the upload dialog', async () => {
    renderSection(fixtureTaxExemptionPort('none'))

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' })
    )

    expect(
      await screen.findByText(
        'Upload your tax exemption certificate for review. Your current tax treatment stays in place until we verify and apply the exemption.'
      )
    ).toBeInTheDocument()
  })

  it('drops a review state read for a workspace the user already left', async () => {
    let release: () => void = () => {}
    const port: TaxExemptionPort = {
      read: vi.fn(async (workspaceId: string) => {
        if (workspaceId !== FIXTURE_WORKSPACE_ID)
          return { ...taxExemptionBodies.none, workspace_id: workspaceId }
        await new Promise<void>((done) => (release = done))
        return taxExemptionBodies.approved
      }),
      upload: vi.fn()
    }
    render(TaxExemptionSection, {
      props: { port },
      global: { plugins: [i18n] }
    })

    await vi.waitFor(() => expect(port.read).toHaveBeenCalledTimes(1))
    setActiveWorkspace('ws-other')
    await screen.findByText(
      'Have a tax exemption certificate? Upload it and our finance team will review it.'
    )
    release()
    await Promise.resolve()

    expect(
      screen.queryByText(
        'No tax on covered purchases from Jan 12, 2027 to Jan 11, 2028.'
      )
    ).not.toBeInTheDocument()
  })
})
