import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'vue'
import { computed, createApp, defineComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { i18n } from '@/i18n'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { installGuestViewOnly } from '@/platform/cloud/signedOutPreview/guestViewOnly'
import {
  markSharedGraphLoaded,
  removeShareSnapshot,
  showSharedGraph,
} from '@/platform/cloud/signedOutPreview/shareSnapshot'
import {
  isSignedOutPreview,
  opensAsAppForGuest,
  rememberGuestShareFiles,
  signedOutPreviewShareId,
  takeGuestReturn,
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { useSharedWorkflowUrlLoader as createSharedWorkflowUrlLoader } from '@/platform/workflow/sharing/composables/useSharedWorkflowUrlLoader'
import { SharedWorkflowLoadError } from '@/platform/workflow/sharing/services/sharedWorkflowLoadError'
import { useWorkflowShareService } from '@/platform/workflow/sharing/services/workflowShareService'
import type { SharedWorkflowPayload } from '@/platform/workflow/sharing/types/shareTypes'
import { useDialogStore } from '@/stores/dialogStore'

const preservedQueryMocks = vi.hoisted(() => ({
  capturePreservedQuery: vi.fn(),
  clearPreservedQuery: vi.fn(),
  hydratePreservedQuery: vi.fn(),
  mergePreservedQueryIntoQuery: vi.fn(),
}))

vi.mock(
  import('@/platform/navigation/preservedQueryManager'),
  () => preservedQueryMocks,
)

vi.mock(import('vue-router'))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(import('@/composables/useAppMode'))

vi.mock(import('@/platform/cloud/signedOutPreview/signedOutPreview'), {
  spy: true,
})

vi.mock(import('@/platform/workflow/sharing/services/workflowShareService'))

vi.mock(import('@/platform/cloud/signedOutPreview/shareSnapshot'), () => ({
  markSharedGraphLoaded: vi.fn(),
  removeShareSnapshot: vi.fn(),
  showSharedGraph: vi.fn(() => Promise.resolve()),
}))

vi.mock(import('@/platform/cloud/signedOutPreview/guestViewOnly'), () => ({
  installGuestViewOnly: vi.fn(() => () => {}),
}))

const mockLoadGraphData = vi.hoisted(() => vi.fn())

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    loadGraphData: mockLoadGraphData,
  },
}))

const apps: App<Element>[] = []

function useSharedWorkflowUrlLoader() {
  let result: ReturnType<typeof createSharedWorkflowUrlLoader> | undefined
  const app = createApp(
    defineComponent({
      setup() {
        result = createSharedWorkflowUrlLoader()
        return () => null
      },
    }),
  )
  app.use(i18n)
  app.mount(document.createElement('div'))
  apps.push(app)
  if (!result) throw new Error('Shared workflow URL loader was not initialized')
  return result
}

function setRouteQuery(query: Record<string, string | string[] | undefined>) {
  const routeQuery = useRoute().query
  for (const key of Object.keys(routeQuery)) delete routeQuery[key]
  Object.assign(routeQuery, query)
}

afterEach(() => apps.splice(0).forEach((app) => app.unmount()))

const mockShowLayoutDialog = vi.hoisted(() => vi.fn())

const mockHideTemplateSelector = vi.hoisted(() => vi.fn())
const mockDialogStack = vi.hoisted(
  () =>
    [] as Array<{
      key: string
      contentProps: Record<string, unknown>
      dialogComponentProps: Record<string, unknown>
    }>,
)

vi.mock<unknown>(import('@/services/dialogService'), () => ({
  useDialogService: () => ({
    showLayoutDialog: mockShowLayoutDialog,
  }),
}))

vi.mock<unknown>(
  import('@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'),
  () => ({
    useWorkflowTemplateSelectorDialog: () => ({
      hide: mockHideTemplateSelector,
    }),
  }),
)

function makePayload(
  overrides: Partial<SharedWorkflowPayload> = {},
): SharedWorkflowPayload {
  return {
    shareId: 'share-id-1',
    workflowId: 'workflow-id-1',
    name: 'Test Workflow',
    listed: true,
    publishedAt: new Date('2026-02-20T00:00:00Z'),
    workflowJson: fromPartial<SharedWorkflowPayload['workflowJson']>({
      nodes: [],
    }),
    assets: [],
    ...overrides,
  }
}

function resolveDialogWithConfirm(payload: SharedWorkflowPayload) {
  getLastDialogOptions().props.onConfirm(payload)
}

function resolveDialogWithOpenOnly(payload: SharedWorkflowPayload) {
  getLastDialogOptions().props.onOpenWithoutImporting(payload)
}

function resolveDialogWithCancel() {
  const call = mockShowLayoutDialog.mock.calls.at(-1)
  if (!call) throw new Error('showLayoutDialog was not called')
  const options = call[0]
  options.props.onCancel()
}

function getLastDialogOptions() {
  const call = mockShowLayoutDialog.mock.calls.at(-1)
  if (!call) throw new Error('showLayoutDialog was not called')
  return call[0]
}

function createDialogInstance(options: {
  key: string
  props: Record<string, unknown>
  dialogComponentProps?: Record<string, unknown>
}) {
  const dialog = {
    key: options.key,
    contentProps: { ...options.props },
    dialogComponentProps: { ...options.dialogComponentProps },
  }
  mockDialogStack.push(dialog)
  return dialog
}

function createDeferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

beforeEach(() => {
  Object.assign(useDialogStore(), { dialogStack: [] })
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
  vi.mocked(useDialogStore().updateDialog).mockReturnValue(false)
})

describe('useSharedWorkflowUrlLoader', () => {
  beforeEach(() => {
    setRouteQuery({})
    mockDialogStack.length = 0
    mockShowLayoutDialog.mockImplementation(createDialogInstance)
    vi.mocked(useDialogStore().updateDialog).mockImplementation(
      (options: {
        key: string
        contentProps?: Record<string, unknown>
        dialogComponentProps?: Record<string, unknown>
      }) => {
        const dialog = mockDialogStack.find((item) => item.key === options.key)
        if (!dialog) return false

        if (options.contentProps) {
          dialog.contentProps = {
            ...dialog.contentProps,
            ...options.contentProps,
          }
        }

        if (options.dialogComponentProps) {
          dialog.dialogComponentProps = {
            ...dialog.dialogComponentProps,
            ...options.dialogComponentProps,
          }
        }

        return true
      },
    )
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue(null)
  })

  it('does nothing when no share query param is present', async () => {
    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()

    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('not-present')
    expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    expect(mockLoadGraphData).not.toHaveBeenCalled()
    expect(useTelemetry()?.trackShareLinkOpened).not.toHaveBeenCalled()
  })

  it('opens dialog immediately with shareId and loads graph on confirm', async () => {
    setRouteQuery({ share: 'share-id-1' })
    const payload = makePayload()
    mockShowLayoutDialog.mockImplementation(() => {
      expect(mockLoadGraphData).not.toHaveBeenCalled()
      resolveDialogWithConfirm(payload)
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('loaded')
    const dialogCall = mockShowLayoutDialog.mock.calls[0][0]
    expect(dialogCall.props.shareId).toBe('share-id-1')
    expect(mockLoadGraphData).toHaveBeenCalledWith(
      { nodes: [] },
      true,
      true,
      'Test Workflow',
      { openSource: 'shared_url', shareId: 'share-id-1', initiator: 'user' },
    )
    expect(useTelemetry()?.trackShareLinkOpened).toHaveBeenCalledWith({
      share_id: 'share-id-1',
      is_authenticated: false,
      view_mode: 'graph',
      is_app_mode: false,
    })
    expect(preservedQueryMocks.capturePreservedQuery).not.toHaveBeenCalled()
    expect(useRouter().replace).toHaveBeenCalledWith({ query: {} })
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'share',
    )
  })

  it('does not capture share auth attribution for authenticated users', async () => {
    setRouteQuery({ share: 'share-id-1' })
    useCurrentUser().isLoggedIn = computed(() => true)
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(makePayload())
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('loaded')
    expect(useTelemetry()?.trackShareLinkOpened).toHaveBeenCalledWith({
      share_id: 'share-id-1',
      is_authenticated: true,
      view_mode: 'graph',
      is_app_mode: false,
    })
    expect(preservedQueryMocks.capturePreservedQuery).not.toHaveBeenCalled()
  })

  it('hides template selector when user confirms opening shared workflow', async () => {
    setRouteQuery({ share: 'share-id-1' })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(makePayload())
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(mockHideTemplateSelector).toHaveBeenCalledTimes(1)
  })

  it('keeps dialog open with opening state while shared workflow loads', async () => {
    setRouteQuery({ share: 'share-id-1' })
    const graphLoad = createDeferred()
    mockLoadGraphData.mockReturnValue(graphLoad.promise)

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loadPromise = loadSharedWorkflowFromUrl()
    await Promise.resolve()
    const dialogOptions = getLastDialogOptions()
    const dialogInstance = mockShowLayoutDialog.mock.results[0].value

    dialogOptions.props.onConfirm(makePayload())
    await Promise.resolve()

    expect(dialogInstance.contentProps.openingAction).toBe('copy-and-open')
    expect(useDialogStore().updateDialog).toHaveBeenCalledWith({
      key: 'open-shared-workflow',
      contentProps: { openingAction: 'copy-and-open' },
    })
    expect(dialogInstance.dialogComponentProps.closable).toBeUndefined()
    expect(
      dialogInstance.dialogComponentProps.dismissOnPointerDownOutside,
    ).toBeUndefined()
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()

    graphLoad.resolve()
    await loadPromise

    expect(useDialogStore().closeDialog).toHaveBeenLastCalledWith({
      key: 'open-shared-workflow',
    })
  })

  it('does not load graph when user cancels dialog', async () => {
    setRouteQuery({ share: 'share-id-1' })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithCancel()
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('cancelled')
    expect(mockLoadGraphData).not.toHaveBeenCalled()
    expect(useRouter().replace).toHaveBeenCalledWith({ query: {} })
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'share',
    )
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'share_auth',
    )
  })

  it('does not hide template selector when user cancels shared workflow dialog', async () => {
    setRouteQuery({ share: 'share-id-1' })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithCancel()
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(mockHideTemplateSelector).not.toHaveBeenCalled()
  })

  it('imports non-owned assets before loading graph when user confirms', async () => {
    setRouteQuery({ share: 'share-id-1' })
    const payload = makePayload({
      assets: [
        {
          id: 'a1',
          name: 'img.png',
          preview_url: '',
          storage_url: '',
          model: false,
          public: false,
          in_library: false,
        },
      ],
    })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(payload)
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('loaded')
    expect(
      useWorkflowShareService().importPublishedAssets,
    ).toHaveBeenCalledWith(['a1'], 'share-id-1')
    expect(
      vi.mocked(useWorkflowShareService().importPublishedAssets).mock
        .invocationCallOrder[0],
    ).toBeLessThan(mockLoadGraphData.mock.invocationCallOrder[0])
  })

  it('does not call import when user chooses open-only', async () => {
    setRouteQuery({ share: 'share-id-1' })
    const payload = makePayload({
      assets: [
        {
          id: 'a1',
          name: 'img.png',
          preview_url: '',
          storage_url: '',
          model: false,
          public: false,
          in_library: false,
        },
      ],
    })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithOpenOnly(payload)
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(mockLoadGraphData).toHaveBeenCalled()
    expect(
      useWorkflowShareService().importPublishedAssets,
    ).not.toHaveBeenCalled()
  })

  it('hides template selector when user chooses open-only', async () => {
    setRouteQuery({ share: 'share-id-1' })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithOpenOnly(makePayload())
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(mockHideTemplateSelector).toHaveBeenCalledTimes(1)
  })

  it('shows toast on import failure and returns loaded-without-assets', async () => {
    setRouteQuery({ share: 'share-id-1' })
    const payload = makePayload({
      assets: [
        {
          id: 'm1',
          name: 'model.safetensors',
          preview_url: '',
          storage_url: '',
          model: true,
          public: false,
          in_library: false,
        },
      ],
    })
    vi.mocked(
      useWorkflowShareService().importPublishedAssets,
    ).mockRejectedValue(new Error('Import failed'))
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(payload)
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('loaded-without-assets')
    expect(mockLoadGraphData).toHaveBeenCalledWith(
      { nodes: [] },
      true,
      true,
      'Test Workflow',
      { openSource: 'shared_url', shareId: 'share-id-1', initiator: 'user' },
    )
    expect(useToast().error).toHaveBeenCalledWith(expect.any(String), {
      description: 'Failed to import workflow assets',
    })
  })

  it('clears share intent when graph load fails after importing assets', async () => {
    setRouteQuery({ share: 'share-id-1', tab: 'assets' })
    const payload = makePayload({
      assets: [
        {
          id: 'a1',
          name: 'img.png',
          preview_url: '',
          storage_url: '',
          model: false,
          public: false,
          in_library: false,
        },
      ],
    })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(payload)
    })
    mockLoadGraphData.mockRejectedValue(new Error('Graph load failed'))

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('failed')
    expect(
      useWorkflowShareService().importPublishedAssets,
    ).toHaveBeenCalledWith(['a1'], 'share-id-1')
    expect(useRouter().replace).toHaveBeenCalledWith({
      query: { tab: 'assets' },
    })
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'share',
    )
  })

  it('filters out in_library assets before importing', async () => {
    setRouteQuery({ share: 'share-id-1' })
    const payload = makePayload({
      assets: [
        {
          id: 'a1',
          name: 'needed.png',
          preview_url: '',
          storage_url: '',
          model: false,
          public: false,
          in_library: false,
        },
        {
          id: 'a2',
          name: 'already-have.png',
          preview_url: '',
          storage_url: '',
          model: false,
          public: false,
          in_library: true,
        },
      ],
    })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(payload)
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(
      useWorkflowShareService().importPublishedAssets,
    ).toHaveBeenCalledWith(['a1'], 'share-id-1')
  })

  it('restores preserved share query before loading', async () => {
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue({
      share: 'preserved-share-id',
    })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(makePayload({ shareId: 'preserved-share-id' }))
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(preservedQueryMocks.hydratePreservedQuery).toHaveBeenCalledWith(
      'share',
    )
    expect(useRouter().replace).toHaveBeenCalledWith({
      query: { share: 'preserved-share-id' },
    })
    const dialogCall = mockShowLayoutDialog.mock.calls[0][0]
    expect(dialogCall.props.shareId).toBe('preserved-share-id')
  })

  it('rejects invalid share parameter values', async () => {
    setRouteQuery({ share: '../../../etc/passwd' })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    const loaded = await loadSharedWorkflowFromUrl()

    expect(loaded).toBe('failed')
    expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    expect(useToast().error).toHaveBeenCalledWith('Error', {
      description: 'Failed to load shared workflow',
    })
    expect(useRouter().replace).toHaveBeenCalledWith({ query: {} })
    expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
      'share',
    )
  })

  it('uses fallback name when payload name is empty', async () => {
    setRouteQuery({ share: 'share-id-1' })
    const payload = makePayload({ name: '' })
    mockShowLayoutDialog.mockImplementation(() => {
      resolveDialogWithConfirm(payload)
    })

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(mockLoadGraphData).toHaveBeenCalledWith(
      expect.anything(),
      true,
      true,
      'Open shared workflow',
      { openSource: 'shared_url', shareId: 'share-id-1', initiator: 'user' },
    )
  })

  it('takes down a saved copy of the editor for a signed-in visitor', async () => {
    setRouteQuery({ share: 'share-id-1' })
    mockShowLayoutDialog.mockImplementation(() =>
      resolveDialogWithConfirm(makePayload()),
    )

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(removeShareSnapshot).toHaveBeenCalled()
    expect(installGuestViewOnly).not.toHaveBeenCalled()
    expect(showSharedGraph).not.toHaveBeenCalled()
  })

  it('takes down a saved copy of the editor when the visitor cancels', async () => {
    setRouteQuery({ share: 'share-id-1' })
    mockShowLayoutDialog.mockImplementation(() => resolveDialogWithCancel())

    const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
    await loadSharedWorkflowFromUrl()

    expect(removeShareSnapshot).toHaveBeenCalled()
  })

  describe('for a guest back signed in from the guest view', () => {
    beforeEach(() => {
      vi.mocked(takeGuestReturn).mockReturnValue(true)
      setRouteQuery({ share: 'share-id-1' })
    })

    it.for([
      { reason: 'unlisted', payload: makePayload({ listed: false }) },
      {
        reason: 'different',
        payload: makePayload({ shareId: 'another-share' }),
      },
    ])(
      'requires confirmation for a $reason share after signup',
      async ({ payload }) => {
        vi.mocked(
          useWorkflowShareService().getSharedWorkflow,
        ).mockResolvedValue(payload)
        mockShowLayoutDialog.mockImplementation(() => resolveDialogWithCancel())
        const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()

        await expect(loadSharedWorkflowFromUrl()).resolves.toBe('cancelled')
        expect(mockShowLayoutDialog).toHaveBeenCalledOnce()
        expect(
          useWorkflowShareService().importPublishedAssets,
        ).not.toHaveBeenCalled()
        expect(mockLoadGraphData).not.toHaveBeenCalled()
      },
    )

    it('copies the share and opens it with no dialog', async () => {
      vi.mocked(opensAsAppForGuest).mockReturnValue(true)
      mockLoadGraphData.mockResolvedValue(true)
      const payload = makePayload({
        assets: [
          {
            id: 'a1',
            name: 'img.png',
            preview_url: '',
            storage_url: '',
            model: false,
            public: false,
            in_library: false,
          },
        ],
      })
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockResolvedValue(
        payload,
      )

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
      const loaded = await loadSharedWorkflowFromUrl()

      expect(loaded).toBe('loaded')
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      expect(
        useWorkflowShareService().importPublishedAssets,
      ).toHaveBeenCalledWith(['a1'], 'share-id-1')
      expect(opensAsAppForGuest).toHaveBeenCalledWith(payload.workflowJson, {
        narrowScreen: expect.any(Boolean),
        returningGuest: true,
      })
      expect(vi.mocked(useAppMode().setMode).mock.calls).toEqual([['app']])
    })
  })

  describe('for a signed-out preview guest', () => {
    beforeEach(() => {
      vi.mocked(isSignedOutPreview).mockReturnValue(true)
      setRouteQuery({ share: 'share-id-1', preview: '1' })
    })

    it('loads the admitted share after the editor clears the query', async () => {
      setRouteQuery({})
      vi.mocked(signedOutPreviewShareId).mockReturnValueOnce('share-id-1')
      const readShare = vi.mocked(useWorkflowShareService().getSharedWorkflow)
      readShare.mockResolvedValue(makePayload())

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()

      await expect(loadSharedWorkflowFromUrl()).resolves.toBe('loaded')
      expect(readShare).toHaveBeenCalledExactlyOnceWith('share-id-1')
      expect(mockLoadGraphData).toHaveBeenCalledOnce()
    })

    it('offers retry and keeps the share URL when the editor rejects the graph', async () => {
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockResolvedValue(
        makePayload(),
      )
      mockLoadGraphData.mockResolvedValueOnce(false)
      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()

      await expect(loadSharedWorkflowFromUrl()).resolves.toBe('failed')
      expect(useToast().error).toHaveBeenCalledWith('Error', {
        description: 'Failed to load shared workflow',
        action: { label: 'Retry', onClick: expect.any(Function) },
      })
      expect(useRouter().replace).not.toHaveBeenCalled()
      expect(markSharedGraphLoaded).not.toHaveBeenCalled()
    })

    it('keeps the share link in the address so a refresh opens it again', async () => {
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockResolvedValue(
        makePayload(),
      )

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
      const loaded = await loadSharedWorkflowFromUrl()

      expect(loaded).toBe('loaded')
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      expect(useRouter().replace).not.toHaveBeenCalled()
      expect(preservedQueryMocks.clearPreservedQuery).not.toHaveBeenCalledWith(
        'share',
      )
    })

    it.for([
      { loaded: true, modes: [['app']] },
      { loaded: false, modes: [] },
    ])(
      'opens an app share as an app on a phone only when the graph loads ($loaded)',
      async ({ loaded, modes }) => {
        vi.mocked(opensAsAppForGuest).mockReturnValue(true)
        mockLoadGraphData.mockResolvedValue(loaded)
        vi.mocked(
          useWorkflowShareService().getSharedWorkflow,
        ).mockResolvedValue(makePayload())

        const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
        await loadSharedWorkflowFromUrl()

        expect(vi.mocked(useAppMode().setMode).mock.calls).toEqual(modes)
      },
    )

    it('lets the guest only look at the graph and hands the saved copy to it', async () => {
      const ds: { scale: number; offset: [number, number] } = {
        scale: 0.8,
        offset: [10, 20],
      }
      const payload = makePayload({
        workflowJson: fromPartial<SharedWorkflowPayload['workflowJson']>({
          nodes: [],
          extra: { ds },
        }),
      })
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockResolvedValue(
        payload,
      )

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
      await loadSharedWorkflowFromUrl()

      expect(installGuestViewOnly).toHaveBeenCalledOnce()
      expect(showSharedGraph).toHaveBeenCalledWith(ds)
      expect(removeShareSnapshot).not.toHaveBeenCalled()
    })

    it('opens the share without waiting for the graph to be drawn', async () => {
      vi.mocked(showSharedGraph).mockReturnValue(new Promise(() => {}))
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockResolvedValue(
        makePayload(),
      )

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()

      await expect(loadSharedWorkflowFromUrl()).resolves.toBe('loaded')
    })

    it.for([
      { case: 'opens as an app', opensAsApp: true, loaded: undefined },
      { case: 'fails to load', opensAsApp: false, loaded: false },
    ])(
      'takes the saved copy down when the share $case',
      async ({ opensAsApp, loaded }) => {
        vi.mocked(opensAsAppForGuest).mockReturnValue(opensAsApp)
        mockLoadGraphData.mockResolvedValue(loaded)
        vi.mocked(
          useWorkflowShareService().getSharedWorkflow,
        ).mockResolvedValue(makePayload())

        const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
        await loadSharedWorkflowFromUrl()

        expect(installGuestViewOnly).not.toHaveBeenCalled()
        expect(showSharedGraph).not.toHaveBeenCalled()
        expect(removeShareSnapshot).toHaveBeenCalled()
      },
    )

    it("hands the share's files to the guest before the graph loads", async () => {
      const payload = makePayload()
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockResolvedValue(
        payload,
      )

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
      await loadSharedWorkflowFromUrl()

      expect(rememberGuestShareFiles).toHaveBeenCalledWith(payload.assets)
      expect(
        vi.mocked(rememberGuestShareFiles).mock.invocationCallOrder[0],
      ).toBeLessThan(mockLoadGraphData.mock.invocationCallOrder[0])
    })

    it('reports an incomplete workflow read as a RUM warning only', async () => {
      const error = new SharedWorkflowLoadError(
        null,
        'Failed to load shared workflow: network error',
      )
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockRejectedValue(
        error,
      )

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
      const loaded = await loadSharedWorkflowFromUrl()

      expect(loaded).toBe('cancelled')
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        error,
        expect.objectContaining({
          errorType: 'error_loading_signed_out_shared_workflow',
          level: 'warning',
          sentryMode: 'never',
        }),
      )
      expect(useToast().error).toHaveBeenCalledWith('Error', {
        description: 'Failed to load shared workflow',
        action: { label: 'Retry', onClick: expect.any(Function) },
      })
    })

    it('reports a failed workflow read once', async () => {
      const error = new Error('share read failed')
      vi.mocked(useWorkflowShareService().getSharedWorkflow).mockRejectedValue(
        error,
      )

      const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
      const loaded = await loadSharedWorkflowFromUrl()

      expect(loaded).toBe('cancelled')
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        error,
        expect.objectContaining({
          errorType: 'error_loading_signed_out_shared_workflow',
        }),
      )
      expect(useToast().error).toHaveBeenCalledWith('Error', {
        description: 'Failed to load shared workflow',
        action: { label: 'Retry', onClick: expect.any(Function) },
      })
      expect(useRouter().replace).not.toHaveBeenCalled()
      expect(markSharedGraphLoaded).not.toHaveBeenCalled()
    })

    it.for([
      { case: 'loads', loaded: undefined, marked: 1 },
      { case: 'fails to load', loaded: false, marked: 0 },
    ])(
      'marks the share as loaded only when its graph $case',
      async ({ loaded, marked }) => {
        mockLoadGraphData.mockResolvedValue(loaded)
        vi.mocked(
          useWorkflowShareService().getSharedWorkflow,
        ).mockResolvedValue(makePayload())

        const { loadSharedWorkflowFromUrl } = useSharedWorkflowUrlLoader()
        await loadSharedWorkflowFromUrl()

        expect(markSharedGraphLoaded).toHaveBeenCalledTimes(marked)
      },
    )
  })
})
