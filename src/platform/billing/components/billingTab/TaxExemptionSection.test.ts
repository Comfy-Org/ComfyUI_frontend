import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import {
  FIXTURE_FILE_NAME,
  FIXTURE_LEGAL_NAME,
  FIXTURE_NEEDS_CHANGES_REASON,
  FIXTURE_WORKSPACE_ID,
  fixtureTaxExemptionPort,
  taxExemptionBodies,
} from '@/platform/billing/taxExemption/__fixtures__/taxExemptionFixtures'
import {
  parseTaxExemption,
  parseTaxExemptionUpload,
} from '@/platform/billing/taxExemption/taxExemptionPort'
import type {
  TaxExemptionPort,
  TaxExemptionStatus,
  TaxExemptionUpload,
} from '@/platform/billing/taxExemption/taxExemptionPort'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

import TaxExemptionSection from './TaxExemptionSection.vue'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/composables/useFeatureFlags'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const SECTION_TITLE = 'Tax exemptions'
const SEND = 'Send for review'
const RECEIVED =
  'We received your certificate. We’ll review it and update its status here.'
const ALREADY_UNDER_REVIEW =
  'A certificate is already under review. We’ll update its status here.'
const CONNECTION_FAILED =
  'The upload didn’t finish. Check your connection and try again.'
const NOT_A_PDF = 'This file isn’t a PDF. Choose a PDF instead.'
const PDF = new File(['%PDF-1.7'], 'certificate.pdf', {
  type: 'application/pdf',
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

function setWorkspaceName(name: string) {
  useTeamWorkspaceStore().workspaces = [
    {
      id: FIXTURE_WORKSPACE_ID,
      name,
      type: 'team',
      created_at: '2026-01-01T00:00:00Z',
      joined_at: '2026-01-02T00:00:00Z',
      role: 'owner',
      subscription_tier: 'PRO',
      members: [],
      membersLoaded: false,
      pendingInvites: [],
      pendingInvitesLoaded: false,
    },
  ]
}

function renderSection(port: TaxExemptionPort) {
  const read = vi.spyOn(port, 'read')
  const upload = vi.spyOn(port, 'upload')
  render(TaxExemptionSection, {
    props: { port },
    global: { plugins: [i18n] },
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
  })

  it.for<{
    status: TaxExemptionStatus
    text: string
    action: string | null
  }>([
    {
      status: 'none',
      text: 'Have a tax exemption certificate? Upload it and our finance team will review it.',
      action: 'Upload certificate',
    },
    {
      status: 'under_review',
      text: 'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
      action: null,
    },
    {
      status: 'needs_changes',
      text: `${FIXTURE_NEEDS_CHANGES_REASON} Upload a new version to keep going.`,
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
  ])(
    'renders the served $status state for a billing manager',
    async ({ status, text, action }) => {
      renderSection(fixtureTaxExemptionPort(status))

      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.getByText(SECTION_TITLE)).toBeInTheDocument()
      expect(
        screen.queryAllByRole('button').map((b) => b.textContent.trim()),
      ).toEqual(action ? [action] : [])
      if (status !== 'none')
        expect(screen.getByText(FIXTURE_FILE_NAME)).toBeInTheDocument()
    },
  )

  it('shows the served calendar dates unshifted in a timezone behind UTC', async () => {
    vi.stubEnv('TZ', 'America/Los_Angeles')
    renderSection(fixtureTaxExemptionPort('approved'))

    expect(
      await screen.findByText(
        'Certificate valid from Jan 12, 2027 to Jan 11, 2028.',
      ),
    ).toBeInTheDocument()
  })

  it.for<{ status: TaxExemptionStatus; text: string }>([
    {
      status: 'none',
      text: 'No tax exemption certificate yet. Ask a workspace owner to upload one.',
    },
    { status: 'needs_changes', text: FIXTURE_NEEDS_CHANGES_REASON },
    {
      status: 'expired',
      text: 'This certificate expired on Jan 11, 2028, so tax applies again.',
    },
  ])(
    'shows the $status state read-only, without asking for an upload, when the server answers can_upload false',
    async ({ status, text }) => {
      renderSection(
        fixtureTaxExemptionPort(status, { served: { can_upload: false } }),
      )

      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    },
  )

  it('reads nothing and renders nothing with tax_exemption_upload_enabled off', async () => {
    setFlag(false)
    const { read } = renderSection(fixtureTaxExemptionPort('none'))

    await Promise.resolve()
    expect(read).not.toHaveBeenCalled()
    expect(screen.queryByText(SECTION_TITLE)).not.toBeInTheDocument()
  })

  it('hides the section for a workspace the server answers is not eligible', async () => {
    const { read } = renderSection(fixtureTaxExemptionPort('not_eligible'))

    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    await Promise.resolve()
    expect(screen.queryByText(SECTION_TITLE)).not.toBeInTheDocument()
    expect(useTelemetry()?.trackTaxExemptionViewed).not.toHaveBeenCalled()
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
      useTelemetry()?.trackTaxExemptionViewed,
    ).toHaveBeenCalledExactlyOnceWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
      status: 'approved',
    })
  })

  it('sends a PDF for review and shows that it was received and is under review', async () => {
    const { upload } = renderSection(fixtureTaxExemptionPort('none'))

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' }),
    )
    expect(screen.getByRole('button', { name: SEND })).toBeDisabled()
    await chooseCertificate()
    await userEvent.click(screen.getByRole('button', { name: SEND }))

    expect(
      await screen.findByText(
        'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
      ),
    ).toBeInTheDocument()
    expect(upload).toHaveBeenCalledWith(FIXTURE_WORKSPACE_ID, PDF)
    expect(useToast().toasts.map((toast) => toast.title)).toContain(RECEIVED)
    expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull()
    expect(useTelemetry()?.trackTaxExemptionUploadOpened).toHaveBeenCalledWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
      status: 'none',
    })
    expect(useTelemetry()?.trackTaxExemptionSubmitted).toHaveBeenCalledWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
    })
  })

  describe.for<{
    how: string
    give: (file: File) => Promise<void>
    giveNothing: () => Promise<void>
  }>([
    {
      how: 'picked',
      give: async (file) => {
        await userEvent.upload(
          await screen.findByTestId('tax-exemption-file-input'),
          file,
          { applyAccept: false },
        )
      },
      giveNothing: async () => {
        await fireEvent(
          await screen.findByTestId('tax-exemption-file-input'),
          new Event('change', { bubbles: true }),
        )
      },
    },
    {
      how: 'dropped',
      give: async (file) => {
        await fireEvent.drop(
          await screen.findByTestId('tax-exemption-file-input'),
          { dataTransfer: { files: [file] } },
        )
      },
      giveNothing: async () => {
        await fireEvent.drop(
          await screen.findByTestId('tax-exemption-file-input'),
          { dataTransfer: { files: [] } },
        )
      },
    },
  ])('when files are $how', ({ give, giveNothing }) => {
    const PNG = new File(['png'], 'photo.png', { type: 'image/png' })
    const SECOND_PDF = new File(['%PDF-1.7 second'], 'second.pdf', {
      type: 'application/pdf',
    })

    async function openDialog() {
      const { upload } = renderSection(fixtureTaxExemptionPort('none'))
      await userEvent.click(
        await screen.findByRole('button', { name: 'Upload certificate' }),
      )
      return upload
    }

    async function expectNotAPdfRefused(upload: TaxExemptionPort['upload']) {
      expect(screen.getByRole('alert')).toHaveTextContent(NOT_A_PDF)
      expect(screen.queryByText(PDF.name)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
      const send = screen.getByRole('button', { name: SEND })
      expect(send).toBeDisabled()
      await userEvent.click(send)
      expect(upload).not.toHaveBeenCalled()
    }

    it('refuses a file that is not a PDF chosen first', async () => {
      const upload = await openDialog()

      await give(PNG)

      await expectNotAPdfRefused(upload)
    })

    it('clears the chosen PDF when a file that is not a PDF replaces it', async () => {
      const upload = await openDialog()
      await give(PDF)

      await give(PNG)

      await expectNotAPdfRefused(upload)
    })

    it('sends only the PDF chosen after a refused file, once', async () => {
      const upload = await openDialog()
      await give(PDF)
      await give(PNG)

      await give(SECOND_PDF)

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: SEND }))
      expect(upload).toHaveBeenCalledExactlyOnceWith(
        FIXTURE_WORKSPACE_ID,
        SECOND_PDF,
      )
    })

    it('keeps the chosen PDF when no file is given', async () => {
      const upload = await openDialog()
      await give(PDF)

      await giveNothing()

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: SEND }))
      expect(upload).toHaveBeenCalledExactlyOnceWith(FIXTURE_WORKSPACE_ID, PDF)
    })
  })

  it('shows a failed upload and sends the same file again on Try again', async () => {
    const port = fixtureTaxExemptionPort('needs_changes')
    const upload = vi
      .spyOn(port, 'upload')
      .mockResolvedValueOnce({ kind: 'failed', reason: 'server_error' })
    renderSection(port)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload new version' }),
    )
    await chooseCertificate()
    await userEvent.click(screen.getByRole('button', { name: SEND }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      CONNECTION_FAILED,
    )
    expect(screen.getByRole('button', { name: SEND })).toBeDisabled()
    expect(useTelemetry()?.trackTaxExemptionUploadFailed).toHaveBeenCalledWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
      reason: 'server_error',
    })

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(
      await screen.findByText(
        'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
      ),
    ).toBeInTheDocument()
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload).toHaveBeenLastCalledWith(FIXTURE_WORKSPACE_ID, PDF)
  })

  function deferred<T>() {
    let resolve: (value: T) => void = () => {}
    const promise = new Promise<T>((done) => (resolve = done))
    return { promise, resolve }
  }
  function serverThatLosesTheUploadResponse() {
    const pending: File[] = []
    let readGate: Promise<void> | null = null
    let uploadGate: Promise<void> | null = null
    const port: TaxExemptionPort = {
      async read(workspaceId) {
        await readGate
        return parseTaxExemption(
          pending.length
            ? taxExemptionBodies.under_review
            : taxExemptionBodies.none,
          workspaceId,
        )
      },
      async upload(_workspaceId, file) {
        if (pending.length)
          return { kind: 'failed', reason: 'already_under_review' }
        pending.push(file)
        await uploadGate
        return { kind: 'failed', reason: 'server_error' }
      },
    }
    function hold(set: (gate: Promise<void>) => void): () => void {
      let release: () => void = () => {}
      set(new Promise<void>((done) => (release = done)))
      return release
    }
    return {
      port,
      pending,
      holdUpload: () => hold((gate) => (uploadGate = gate)),
      holdRead: () => hold((gate) => (readGate = gate)),
    }
  }

  async function sendCertificate() {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' }),
    )
    await chooseCertificate()
    await userEvent.click(screen.getByRole('button', { name: SEND }))
  }

  it('confirms an accepted upload whose response was lost by reading the same workspace, without sending it again', async () => {
    const server = serverThatLosesTheUploadResponse()
    const { read, upload } = renderSection(server.port)

    await sendCertificate()

    expect(
      await screen.findByText(
        'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
      ),
    ).toBeInTheDocument()
    expect(upload).toHaveBeenCalledExactlyOnceWith(FIXTURE_WORKSPACE_ID, PDF)
    expect(read).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenLastCalledWith(FIXTURE_WORKSPACE_ID)
    expect(server.pending).toEqual([PDF])
    expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull()
    expect(
      useToast().toasts.map(({ kind, title }) => ({ kind, title })),
    ).toEqual([{ kind: 'info', title: ALREADY_UNDER_REVIEW }])
    expect(
      useTelemetry()?.trackTaxExemptionSubmitted,
    ).toHaveBeenCalledExactlyOnceWith({ workspace_id: FIXTURE_WORKSPACE_ID })
    expect(useTelemetry()?.trackTaxExemptionUploadFailed).not.toHaveBeenCalled()
  })

  const OTHER_TAB_FILE = 'other-tab.pdf'

  it.for<{ name: string; onRecord: string; answer: () => Promise<Response> }>([
    {
      name: 'upload never arrived, other file stored',
      onRecord: OTHER_TAB_FILE,
      answer: () => Promise.reject(new TypeError('Failed to fetch')),
    },
    {
      name: 'upload got a 503, other file stored',
      onRecord: OTHER_TAB_FILE,
      answer: async () => new Response(null, { status: 503 }),
    },
    {
      name: 'upload stored, response lost',
      onRecord: PDF.name,
      answer: () => Promise.reject(new TypeError('Failed to fetch')),
    },
  ])(
    '$name: shows under review without claiming receipt',
    async ({ onRecord, answer }) => {
      const uploadSettles = deferred<void>()
      let fileOnRecord: string | null = null
      const fetchApi = vi
        .spyOn(api, 'fetchApi')
        .mockImplementation(async (_route, init) => {
          if (init?.method === 'POST') {
            await uploadSettles.promise
            return answer()
          }
          return Response.json(
            fileOnRecord
              ? { ...taxExemptionBodies.under_review, file_name: fileOnRecord }
              : taxExemptionBodies.none,
          )
        })
      render(TaxExemptionSection, { global: { plugins: [i18n] } })

      await sendCertificate()
      fileOnRecord = onRecord
      uploadSettles.resolve()

      expect(await screen.findByText('Under review')).toBeInTheDocument()
      await vi.waitFor(() =>
        expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull(),
      )
      expect(screen.getByText(onRecord)).toBeInTheDocument()
      expect(
        useToast().toasts.map(({ kind, title }) => ({ kind, title })),
      ).toEqual([{ kind: 'info', title: ALREADY_UNDER_REVIEW }])
      expect(
        fetchApi.mock.calls.filter(([, init]) => init?.method === 'POST'),
      ).toHaveLength(1)
    },
  )

  it.for([
    { status: 'none', sections: 1 },
    { status: 'not_eligible', sections: 0 },
  ] as const)(
    'closes the dialog when recovery returns $status without upload permission',
    async ({ status, sections }) => {
      const port = fixtureTaxExemptionPort('none', { upload: { status: 503 } })
      const { read, upload } = renderSection(port)
      await userEvent.click(
        await screen.findByRole('button', { name: 'Upload certificate' }),
      )
      await chooseCertificate()
      read.mockImplementation(
        fixtureTaxExemptionPort(status, { served: { can_upload: false } }).read,
      )

      await userEvent.click(screen.getByRole('button', { name: SEND }))

      await vi.waitFor(() =>
        expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull(),
      )
      expect(screen.queryAllByText(SECTION_TITLE)).toHaveLength(sections)
      expect(
        screen.queryByRole('button', { name: 'Upload certificate' }),
      ).toBeNull()
      expect(upload).toHaveBeenCalledExactlyOnceWith(FIXTURE_WORKSPACE_ID, PDF)
      expect(useTelemetry()?.trackTaxExemptionSubmitted).not.toHaveBeenCalled()
    },
  )

  it('keeps Try again and claims nothing when the review state cannot be confirmed after a lost response', async () => {
    const port = fixtureTaxExemptionPort('none', {
      upload: { status: 503, body: null },
    })
    vi.spyOn(port, 'read')
      .mockImplementationOnce((workspaceId) =>
        fixtureTaxExemptionPort('none').read(workspaceId),
      )
      .mockResolvedValue(null)
    render(TaxExemptionSection, {
      props: { port },
      global: { plugins: [i18n] },
    })

    await sendCertificate()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      CONNECTION_FAILED,
    )
    expect(port.read).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    expect(screen.getByText(PDF.name)).toBeVisible()
    expect(useToast().toasts.map((toast) => toast.title)).not.toContain(
      RECEIVED,
    )
    expect(
      useTelemetry()?.trackTaxExemptionUploadFailed,
    ).toHaveBeenCalledExactlyOnceWith({
      workspace_id: FIXTURE_WORKSPACE_ID,
      reason: 'server_error',
    })
    expect(useTelemetry()?.trackTaxExemptionSubmitted).not.toHaveBeenCalled()
  })

  it.for<{
    during: 'upload' | 'read'
    how: string
    leave: () => void
  }>([
    {
      during: 'upload',
      how: 'switching workspace',
      leave: () => setActiveWorkspace('ws-other'),
    },
    {
      during: 'upload',
      how: 'the flag turning off',
      leave: () => setFlag(false),
    },
    {
      during: 'read',
      how: 'switching workspace',
      leave: () => setActiveWorkspace('ws-other'),
    },
    {
      during: 'read',
      how: 'the flag turning off',
      leave: () => setFlag(false),
    },
  ])(
    'ignores a late answer after $how during the $during',
    async ({ during, leave }) => {
      const server = serverThatLosesTheUploadResponse()
      const { read } = renderSection(server.port)
      await screen.findByRole('button', { name: 'Upload certificate' })
      const release =
        during === 'upload' ? server.holdUpload() : server.holdRead()

      await sendCertificate()
      await vi.waitFor(() =>
        expect(read).toHaveBeenCalledTimes(during === 'upload' ? 1 : 2),
      )
      leave()
      release()
      await vi.waitFor(() =>
        expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull(),
      )

      expect(
        read.mock.calls.filter(([id]) => id === FIXTURE_WORKSPACE_ID),
      ).toHaveLength(during === 'upload' ? 1 : 2)
      expect(useToast().toasts.map((toast) => toast.title)).not.toContain(
        RECEIVED,
      )
      expect(
        screen.queryByText(
          'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
        ),
      ).toBeNull()
    },
  )

  const LATE_ANSWERS: { answer: string; upload: TaxExemptionUpload }[] = [
    {
      answer: 'a success',
      upload: parseTaxExemptionUpload(
        200,
        taxExemptionBodies.under_review,
        FIXTURE_WORKSPACE_ID,
      ),
    },
    {
      answer: 'a 409',
      upload: { kind: 'failed', reason: 'already_under_review' },
    },
    { answer: 'a 403', upload: { kind: 'failed', reason: 'forbidden' } },
  ]
  const LEAVES: { how: string; leave: () => void }[] = [
    { how: 'switching workspace', leave: () => setActiveWorkspace('ws-other') },
    { how: 'the flag turning off', leave: () => setFlag(false) },
  ]

  it.for(
    LATE_ANSWERS.flatMap((answer) =>
      LEAVES.map((leave) => ({ ...answer, ...leave })),
    ),
  )(
    'drops $answer that arrives after $how during the upload',
    async ({ upload: late, leave }) => {
      const answer = deferred<TaxExemptionUpload>()
      const port: TaxExemptionPort = {
        read: vi.fn(async (workspaceId: string) =>
          parseTaxExemption(
            { ...taxExemptionBodies.none, workspace_id: workspaceId },
            workspaceId,
          ),
        ),
        upload: vi.fn(() => answer.promise),
      }
      render(TaxExemptionSection, {
        props: { port },
        global: { plugins: [i18n] },
      })

      await sendCertificate()
      await vi.waitFor(() => expect(port.upload).toHaveBeenCalledOnce())
      leave()
      answer.resolve(late)
      await vi.waitFor(() =>
        expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull(),
      )

      expect(
        vi
          .mocked(port.read)
          .mock.calls.filter(([id]) => id === FIXTURE_WORKSPACE_ID),
      ).toHaveLength(1)
      expect(useToast().toasts).toEqual([])
      expect(
        screen.queryByText(
          'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
        ),
      ).toBeNull()
    },
  )

  it.for<{
    name: string
    second: TaxExemptionUpload
    recovered: TaxExemptionStatus
    alert: string | null
  }>([
    {
      name: 'keeps the next attempt’s Try again when a canceled attempt fails late',
      second: { kind: 'failed', reason: 'server_error' },
      recovered: 'none',
      alert: CONNECTION_FAILED,
    },
    {
      name: 'shows one receipt when a canceled attempt fails after the next one was received',
      second: parseTaxExemptionUpload(
        200,
        taxExemptionBodies.under_review,
        FIXTURE_WORKSPACE_ID,
      ),
      recovered: 'under_review',
      alert: null,
    },
  ])('$name', async ({ second, recovered, alert }) => {
    const uploads = [
      deferred<TaxExemptionUpload>(),
      deferred<TaxExemptionUpload>(),
    ]
    const recoveryRead = deferred<void>()
    let reads = 0
    const port: TaxExemptionPort = {
      async read(workspaceId) {
        if (reads++ > 0) await recoveryRead.promise
        return parseTaxExemption(
          reads > 1 ? taxExemptionBodies[recovered] : taxExemptionBodies.none,
          workspaceId,
        )
      },
      upload: vi.fn(
        () => uploads[vi.mocked(port.upload).mock.calls.length - 1].promise,
      ),
    }
    render(TaxExemptionSection, {
      props: { port },
      global: { plugins: [i18n] },
    })

    await sendCertificate()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await sendCertificate()
    uploads[1].resolve(second)
    await vi.waitFor(() => expect(reads).toBe(second.kind === 'failed' ? 2 : 1))
    uploads[0].resolve({ kind: 'failed', reason: 'server_error' })
    await vi.waitFor(() => expect(port.upload).toHaveBeenCalledTimes(2))
    recoveryRead.resolve()

    if (alert) expect(await screen.findByRole('alert')).toHaveTextContent(alert)
    else
      await vi.waitFor(() =>
        expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull(),
      )
    await vi.waitFor(() => expect(reads).toBe(second.kind === 'failed' ? 2 : 1))
    expect(
      useToast().toasts.filter((toast) => toast.title === RECEIVED),
    ).toHaveLength(alert ? 0 : 1)
  })

  it.for<[number, string]>([
    [413, 'This file is too large. Choose a PDF under 3 MB.'],
    [415, NOT_A_PDF],
    [
      422,
      'We couldn’t read this PDF. It may be damaged or password protected. Try another file.',
    ],
  ])('asks for another file on HTTP %i', async ([status, message]) => {
    renderSection(
      fixtureTaxExemptionPort('expired', { upload: { status, body: null } }),
    )

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload new certificate' }),
    )
    await chooseCertificate()
    await userEvent.click(screen.getByRole('button', { name: SEND }))

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(
      screen.getByText(
        'This certificate expired on Jan 11, 2028, so tax applies again. Upload a new certificate to renew it.',
      ),
    ).toBeInTheDocument()
  })

  it.for<{ status: number; reason: string; message: string }>([
    {
      status: 409,
      reason: 'already_under_review',
      message:
        'A certificate is already under review. We’ll update its status here.',
    },
    {
      status: 403,
      reason: 'forbidden',
      message: 'Only a workspace owner can upload a certificate.',
    },
  ])(
    're-reads the review state after HTTP $status before offering another upload',
    async ({ status, reason, message }) => {
      const port = fixtureTaxExemptionPort('none', {
        upload: { status, body: null },
      })
      const read = vi
        .spyOn(port, 'read')
        .mockImplementationOnce((workspaceId) =>
          fixtureTaxExemptionPort('none').read(workspaceId),
        )
        .mockImplementation((workspaceId) =>
          fixtureTaxExemptionPort('under_review').read(workspaceId),
        )
      render(TaxExemptionSection, {
        props: { port },
        global: { plugins: [i18n] },
      })

      await userEvent.click(
        await screen.findByRole('button', { name: 'Upload certificate' }),
      )
      await chooseCertificate()
      await userEvent.click(screen.getByRole('button', { name: SEND }))

      expect(
        await screen.findByText(
          'Sent Jan 5, 2027. Your current tax stays in place until we approve it.',
        ),
      ).toBeInTheDocument()
      expect(read).toHaveBeenCalledTimes(2)
      expect(screen.queryByTestId('tax-exemption-upload-dialog')).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
      expect(useToast().toasts.map((toast) => toast.description)).toContain(
        message,
      )
      expect(
        useTelemetry()?.trackTaxExemptionUploadFailed,
      ).toHaveBeenCalledWith({ workspace_id: FIXTURE_WORKSPACE_ID, reason })
    },
  )

  it.for<{ legalName: string | undefined; rows: string[] }>([
    {
      legalName: FIXTURE_LEGAL_NAME,
      rows: ['Billing account', 'Legal name'],
    },
    { legalName: undefined, rows: ['Billing account'] },
  ])(
    'shows the legal name row only when the server sends one ($legalName)',
    async ({ legalName, rows }) => {
      setWorkspaceName('Comfy Studios')
      renderSection(
        fixtureTaxExemptionPort('none', { served: { legal_name: legalName } }),
      )

      await userEvent.click(
        await screen.findByRole('button', { name: 'Upload certificate' }),
      )
      const dialog = await screen.findByTestId('tax-exemption-upload-dialog')

      expect(
        within(dialog)
          .getAllByRole('term')
          .map((term) => term.textContent.trim()),
      ).toEqual(rows)
      expect(dialog).toHaveTextContent('Comfy Studios')
      if (legalName) expect(dialog).toHaveTextContent(legalName)
    },
  )

  it('shows the description copy from the ticket in the upload dialog', async () => {
    renderSection(fixtureTaxExemptionPort('none'))

    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' }),
    )

    expect(
      await screen.findByText(
        'Upload your tax exemption certificate for review. Your current tax treatment stays in place until we verify and apply the exemption.',
      ),
    ).toBeInTheDocument()
  })

  it('hides the previous certificate while reading the next workspace', async () => {
    const { read } = renderSection(fixtureTaxExemptionPort('approved'))
    await screen.findByText(FIXTURE_FILE_NAME)

    const next = deferred<null>()
    read.mockReturnValueOnce(next.promise)
    setActiveWorkspace('ws-other')
    await nextTick()

    expect(read).toHaveBeenLastCalledWith('ws-other')
    expect(screen.queryByText(SECTION_TITLE)).not.toBeInTheDocument()
    next.resolve(null)
  })

  it('discards a selected PDF when switching to another eligible workspace', async () => {
    const { read, upload } = renderSection(fixtureTaxExemptionPort('none'))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' }),
    )
    await chooseCertificate()
    expect(screen.getByRole('button', { name: SEND })).toBeEnabled()

    read.mockImplementationOnce(
      fixtureTaxExemptionPort('needs_changes', {
        served: { workspace_id: 'ws-other' },
      }).read,
    )
    setActiveWorkspace('ws-other')
    await screen.findByText(FIXTURE_FILE_NAME)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', { name: 'Upload new version' }),
    )
    expect(await screen.findByRole('button', { name: SEND })).toBeDisabled()
    expect(upload).not.toHaveBeenCalled()
  })

  it('keeps the selected PDF when config refreshes without changing eligibility', async () => {
    const config = shallowRef({ tax_exemption_upload_enabled: true })
    const features = useFeatureFlags()
    vi.mocked(useFeatureFlags).mockReturnValue({
      ...features,
      flags: {
        ...features.flags,
        get taxExemptionUploadEnabled() {
          return config.value.tax_exemption_upload_enabled
        },
      },
    })
    const { read } = renderSection(fixtureTaxExemptionPort('none'))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' }),
    )
    await chooseCertificate()

    config.value = { ...config.value }
    await nextTick()

    expect(screen.getByRole('button', { name: SEND })).toBeEnabled()
    expect(read).toHaveBeenCalledOnce()
  })

  it('requires a new click to upload after the feature returns', async () => {
    renderSection(fixtureTaxExemptionPort('none'))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Upload certificate' }),
    )
    await screen.findByRole('dialog')
    setFlag(false)
    await nextTick()
    expect(screen.queryByText(SECTION_TITLE)).not.toBeInTheDocument()

    setFlag(true)
    await screen.findByText(SECTION_TITLE)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('drops a review state read for a workspace the user already left', async () => {
    let release: () => void = () => {}
    const port: TaxExemptionPort = {
      read: vi.fn(async (workspaceId: string) => {
        if (workspaceId !== FIXTURE_WORKSPACE_ID)
          return parseTaxExemption(
            { ...taxExemptionBodies.none, workspace_id: workspaceId },
            workspaceId,
          )
        await new Promise<void>((done) => (release = done))
        return parseTaxExemption(taxExemptionBodies.approved, workspaceId)
      }),
      upload: vi.fn(),
    }
    render(TaxExemptionSection, {
      props: { port },
      global: { plugins: [i18n] },
    })

    await vi.waitFor(() => expect(port.read).toHaveBeenCalledTimes(1))
    setActiveWorkspace('ws-other')
    await screen.findByText(
      'Have a tax exemption certificate? Upload it and our finance team will review it.',
    )
    release()
    await vi.mocked(port.read).mock.results[0].value
    await nextTick()

    expect(
      screen.queryByText(
        'Certificate valid from Jan 12, 2027 to Jan 11, 2028.',
      ),
    ).not.toBeInTheDocument()
  })
})
