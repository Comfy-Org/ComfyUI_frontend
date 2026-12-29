import type { BillingEventsResponse } from '@comfyorg/billing-core'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, reactive, ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { billingApi } from '@/platform/billing/api/billingApi'
import {
  EventType,
  useCustomerEventsService,
} from '@/platform/billing/api/customerEventsService'
import type { BillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import type { WorkspaceIdentityAccess } from '@/platform/workspace/ports/workspaceIdentity'
import { testI18n } from '@/utils/__tests__/testI18n'

import UsageLogsTable from './UsageLogsTable.vue'

vi.mock(import('@/platform/billing/api/customerEventsService'))
vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/platform/workspace/ports/workspaceIdentity'))

const CONFIRMED_AT_MS = Date.parse('2024-06-15T12:30:00Z')

const mockPendingTopup = vi.hoisted(() => ({
  consumeCompletedTopup: vi.fn().mockReturnValue({ startedAtMs: Date.now() }),
}))
vi.mock<unknown>(
  import('@/platform/billing/composables/usePendingTopup'),
  () => ({
    usePendingTopup: () => mockPendingTopup,
  }),
)

vi.mock(import('@/platform/billing/composables/useBillingRouting'))

vi.mock(import('@/platform/billing/api/billingApi'))

// The table only ever calls `readEvents`; the other five are here so the
// factory satisfies `BillingReadRail` and the module type stays checked.
const mockBillingReadRail = vi.hoisted(() => ({
  enabled: false,
  readStatus: vi.fn(),
  readBalance: vi.fn(),
  readPlans: vi.fn(),
  readCapabilities: vi.fn(),
  readPaymentMethods: vi.fn(),
  readEvents: vi.fn<BillingReadRail['readEvents']>(),
}))
vi.mock(import('@/platform/billing/composables/useBillingReadRail'), () => ({
  useBillingReadRail: () => {
    if (!mockBillingReadRail.enabled) return null
    const { enabled: _enabled, ...rail } = mockBillingReadRail
    return rail
  },
}))

async function flushMicrotasks() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

function setWorkspaceBilling(value: boolean) {
  useBillingRouting().shouldUseWorkspaceBilling = computed(() => value)
}

function makeEventsResponse(
  events: BillingEventsResponse['events'],
  overrides: Record<string, unknown> = {},
): BillingEventsResponse {
  return {
    events,
    total: events.length,
    page: 1,
    limit: 7,
    totalPages: 1,
    ...overrides,
  }
}

describe('UsageLogsTable', () => {
  let workspaceIdentity: WorkspaceIdentityAccess & {
    initSettled: boolean
    activeWorkspaceId: string | null
  }

  const mockEventsResponse = makeEventsResponse([
    {
      event_id: 'event-1',
      event_type: 'credit_added',
      params: {
        amount: 1000,
        transaction_id: 'txn-123',
      },
      createdAt: '2024-01-01T10:00:00Z',
    },
    {
      event_id: 'event-2',
      event_type: 'api_usage_completed',
      params: {
        api_name: 'Image Generation',
        model: 'sdxl-base',
        duration: 5000,
      },
      createdAt: '2024-01-02T10:00:00Z',
    },
  ])

  beforeEach(() => {
    workspaceIdentity = reactive({
      workspaces: [],
      activeWorkspace: null as WorkspaceIdentityAccess['activeWorkspace'],
      activeWorkspaceId: null as string | null,
      initSettled: false,
      isInPersonalWorkspace: false,
      workspaceTransitionGeneration: 0,
      identityGeneration: 0,
    })
    vi.mocked(useWorkspaceIdentity).mockReturnValue(workspaceIdentity)
    setWorkspaceBilling(true)
    vi.mocked(billingApi.getBillingEvents).mockResolvedValue(mockEventsResponse)
    mockBillingReadRail.readEvents.mockResolvedValue({
      status: 'ok',
      value: mockEventsResponse,
    })
    mockBillingReadRail.enabled = false
  })

  function renderComponent() {
    return render(UsageLogsTable, {
      global: {
        plugins: [testI18n, getActivePinia()!],
      },
    })
  }

  async function renderLoaded() {
    const result = renderComponent()
    await waitFor(() => {
      expect(screen.getByRole('table')).toBeInTheDocument()
    })
    return result
  }

  describe('loading states', () => {
    it('loads activity on mount without an external refresh', async () => {
      await renderLoaded()

      expect(billingApi.getBillingEvents).toHaveBeenCalledTimes(1)
    })

    it('loads nothing until workspace routing is known', async () => {
      const workspaceBilling = ref(false)
      useBillingRouting().shouldUseWorkspaceBilling = computed(
        () => workspaceBilling.value,
      )

      renderComponent()
      await flushMicrotasks()

      expect(billingApi.getBillingEvents).not.toHaveBeenCalled()
      expect(screen.getByRole('progressbar')).toBeInTheDocument()

      workspaceBilling.value = true

      await waitFor(() => {
        expect(screen.getByRole('table')).toBeInTheDocument()
      })
      expect(billingApi.getBillingEvents).toHaveBeenCalledTimes(1)
    })

    it('reads nothing when a parent refreshes while routing is unknown', async () => {
      setWorkspaceBilling(false)
      const table = ref<InstanceType<typeof UsageLogsTable>>()
      render(
        defineComponent({
          setup: () => () => h(UsageLogsTable, { ref: table }),
        }),
        { global: { plugins: [testI18n, getActivePinia()!] } },
      )
      await flushMicrotasks()

      assert.exists(table.value)
      await table.value.refresh()

      expect(billingApi.getBillingEvents).not.toHaveBeenCalled()
      expect(screen.getByRole('progressbar')).toBeInTheDocument()
      expect(
        screen.queryByText('Failed to load activity. Please try again.'),
      ).not.toBeInTheDocument()
    })

    it('shows the load error once workspace init has settled with no workspace', async () => {
      setWorkspaceBilling(false)

      renderComponent()
      await flushMicrotasks()
      expect(screen.getByRole('progressbar')).toBeInTheDocument()

      workspaceIdentity.initSettled = true

      await waitFor(() => {
        expect(
          screen.getByText('Failed to load activity. Please try again.'),
        ).toBeInTheDocument()
      })
      expect(billingApi.getBillingEvents).not.toHaveBeenCalled()
    })

    it('shows a loading spinner while the initial load is in flight', () => {
      vi.mocked(billingApi.getBillingEvents).mockReturnValue(
        new Promise(() => {}),
      )

      renderComponent()

      expect(screen.getByRole('progressbar')).toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
    })

    it('shows a localized fallback instead of a raw Error message', async () => {
      vi.mocked(billingApi.getBillingEvents).mockRejectedValue(
        new Error('Network error'),
      )

      renderComponent()

      await waitFor(() => {
        expect(
          screen.getByText(
            'Something went wrong while loading activity. Please refresh and try again.',
          ),
        ).toBeInTheDocument()
      })
      expect(screen.queryByText('Network error')).not.toBeInTheDocument()
    })

    it('shows a localized fallback when the read returns nothing', async () => {
      vi.mocked(billingApi.getBillingEvents).mockResolvedValue(null as never)

      renderComponent()

      await waitFor(() => {
        expect(
          screen.getByText('Failed to load activity. Please try again.'),
        ).toBeInTheDocument()
      })
    })

    it('shows data table without a paginator when one page holds every event', async () => {
      vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
        makeEventsResponse(mockEventsResponse.events, { total: 7 }),
      )

      await renderLoaded()

      expect(
        screen.queryByRole('button', { name: 'Next' }),
      ).not.toBeInTheDocument()
    })
  })

  describe('data rendering', () => {
    describe('member column', () => {
      beforeEach(() => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      })

      const withMember = (member: Record<string, unknown>) =>
        makeEventsResponse([
          {
            event_id: 'event-1',
            event_type: EventType.API_USAGE_COMPLETED,
            createdAt: '2024-01-01T10:00:00Z',
            ...member,
          },
          {
            event_id: 'event-2',
            event_type: EventType.API_USAGE_COMPLETED,
            createdAt: '2024-01-02T10:00:00Z',
          },
        ])

      it('is hidden when no row carries member info', async () => {
        await renderLoaded()

        expect(
          screen.queryByRole('columnheader', { name: 'Member' }),
        ).not.toBeInTheDocument()
      })

      it('keeps the 1.60 columns when the new UX is off even with served member info', async () => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = false
        vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
          withMember({ member_display_name: 'Ada Lovelace' }),
        )

        await renderLoaded()

        expect(
          screen.queryByRole('columnheader', { name: 'Member' }),
        ).not.toBeInTheDocument()
        expect(screen.queryByText('Ada Lovelace')).not.toBeInTheDocument()
      })

      it('shows the display name, with a dash for rows without one', async () => {
        vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
          withMember({ member_display_name: 'Ada Lovelace' }),
        )
        await renderLoaded()

        expect(
          screen.getByRole('columnheader', { name: 'Member' }),
        ).toBeInTheDocument()
        const [, firstRow, secondRow] = screen.getAllByRole('row')
        expect(firstRow).toHaveTextContent('Ada Lovelace')
        expect(within(secondRow).getAllByRole('cell')[3]).toHaveTextContent(
          /^-$/,
        )
      })

      it('falls back to the email when there is no display name', async () => {
        vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
          withMember({ member_email: 'ada@example.com' }),
        )
        await renderLoaded()

        expect(screen.getByText('ada@example.com')).toBeInTheDocument()
      })

      it('marks a former member', async () => {
        vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
          withMember({
            member_display_name: 'Ada Lovelace',
            member_former: true,
          }),
        )
        await renderLoaded()

        expect(
          screen.getByText('Ada Lovelace (former member)'),
        ).toBeInTheDocument()
      })

      it('marks a former member known only by email', async () => {
        vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
          withMember({ member_email: 'ada@example.com', member_former: true }),
        )
        await renderLoaded()

        expect(
          screen.getByText('ada@example.com (former member)'),
        ).toBeInTheDocument()
      })

      it('follows the rows on the current page', async () => {
        const user = userEvent.setup()
        vi.mocked(billingApi.getBillingEvents).mockImplementation(
          async (params) =>
            params?.page === 2
              ? makeEventsResponse(mockEventsResponse.events, {
                  page: 2,
                  total: 20,
                })
              : {
                  ...withMember({ member_display_name: 'Ada Lovelace' }),
                  total: 20,
                },
        )
        await renderLoaded()
        expect(
          screen.getByRole('columnheader', { name: 'Member' }),
        ).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Page 2' }))

        await waitFor(() =>
          expect(
            screen.queryByRole('columnheader', { name: 'Member' }),
          ).not.toBeInTheDocument(),
        )
      })

      it('shows the column for rows read through the billing rail', async () => {
        mockBillingReadRail.enabled = true
        mockBillingReadRail.readEvents.mockResolvedValue({
          status: 'ok',
          value: withMember({ member_display_name: 'Ada Lovelace' }),
        })
        await renderLoaded()

        expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
      })
    })

    it('renders event type badges', async () => {
      await renderLoaded()

      expect(useCustomerEventsService().formatEventType).toHaveBeenCalled()
      expect(useCustomerEventsService().getEventSeverity).toHaveBeenCalled()
    })

    it.for([1000, '1000'])(
      'renders credit added details with the formatted amount %j',
      async (amount) => {
        vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
          makeEventsResponse([
            {
              event_id: 'event-1',
              event_type: EventType.CREDIT_ADDED,
              params: { amount },
              createdAt: '2024-01-01T10:00:00Z',
            },
          ]),
        )

        await renderLoaded()

        expect(screen.getByText(/Added \$/)).toBeInTheDocument()
        expect(useCustomerEventsService().formatAmount).toHaveBeenCalledWith(
          1000,
        )
      },
    )

    it.for([
      {
        case: 'a grant that covered earlier usage',
        split: {
          uncovered_usage_applied_cents: 1349,
          made_available_cents: 125,
        },
        lines: ['$13.49 covered earlier usage', '$1.25 became available'],
      },
      {
        case: 'a grant used up by earlier usage',
        split: { uncovered_usage_applied_cents: 1474, made_available_cents: 0 },
        lines: ['$14.74 covered earlier usage', '$0.00 became available'],
      },
      {
        case: 'a grant with no earlier usage to cover',
        split: { uncovered_usage_applied_cents: 0, made_available_cents: 1474 },
        lines: [],
      },
      {
        case: 'a malformed negative split',
        split: {
          uncovered_usage_applied_cents: -5,
          made_available_cents: 1479,
        },
        lines: [],
      },
      { case: 'a grant served without a split', split: {}, lines: [] },
    ])('shows where the credits went for $case', async ({ split, lines }) => {
      vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
        makeEventsResponse([
          {
            event_id: 'event-1',
            event_type: EventType.CREDIT_ADDED,
            params: { amount: 1474, ...split },
            createdAt: '2024-01-01T10:00:00Z',
          },
        ]),
      )

      await renderLoaded()

      expect(screen.getByText('Added $14.74')).toBeInTheDocument()
      expect(
        screen
          .queryAllByText(/covered earlier usage|became available/)
          .map((line) => line.textContent.trim()),
      ).toEqual(lines)
    })

    it.for([
      {
        case: 'a fully discounted grant',
        params: {
          amount: 0,
          granted_cents: 1474,
          uncovered_usage_applied_cents: 1349,
          made_available_cents: 125,
        },
        added: 'Added $14.74',
      },
      {
        case: 'a free grant with no earlier usage to cover',
        params: {
          amount: 0,
          granted_cents: 1474,
          uncovered_usage_applied_cents: 0,
          made_available_cents: 1474,
        },
        added: 'Added $14.74',
      },
      {
        case: 'a grant served without its granted amount',
        params: { amount: 1000 },
        added: 'Added $10.00',
      },
    ])('shows the credits granted for $case', async ({ params, added }) => {
      vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
        makeEventsResponse([
          {
            event_id: 'event-1',
            event_type: EventType.CREDIT_ADDED,
            params,
            createdAt: '2024-01-01T10:00:00Z',
          },
        ]),
      )

      await renderLoaded()

      expect(screen.getByText(added)).toBeInTheDocument()
    })

    it('renders API usage details with api name and model', async () => {
      await renderLoaded()

      expect(screen.getByText('Image Generation')).toBeInTheDocument()
      expect(screen.getByText(/sdxl-base/)).toBeInTheDocument()
    })

    it('renders account created details', async () => {
      vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
        makeEventsResponse([
          {
            event_id: 'event-3',
            event_type: 'account_created',
            params: {},
            createdAt: '2024-01-01T10:00:00Z',
          },
        ]),
      )

      renderComponent()

      await waitFor(() => {
        expect(screen.getByText('Account initialized')).toBeInTheDocument()
      })
    })

    it('renders formatted dates', async () => {
      await renderLoaded()

      expect(useCustomerEventsService().formatDate).toHaveBeenCalled()
    })

    it('renders info buttons for events with additional info', async () => {
      vi.mocked(useCustomerEventsService().hasAdditionalInfo).mockReturnValue(
        true,
      )

      await renderLoaded()

      const infoButtons = screen.getAllByRole('button', {
        name: 'Additional Info',
      })
      expect(infoButtons.length).toBeGreaterThan(0)
    })

    it('shows the service tooltip content with one param per line', async () => {
      vi.mocked(useCustomerEventsService().getTooltipContent).mockReturnValue(
        'Amount: 1,000\nModel: test-model',
      )
      await renderLoaded()

      const [firstInfoButton] = screen.getAllByRole('button', {
        name: 'Additional Info',
      })
      await userEvent.hover(firstInfoButton)

      expect((await screen.findByRole('tooltip')).textContent).toBe(
        'Amount: 1,000\nModel: test-model',
      )
    })

    it('keeps params outside the allowlist out of the tooltip', async () => {
      vi.mocked(billingApi.getBillingEvents).mockResolvedValue(
        makeEventsResponse([
          {
            event_id: 'event-4',
            event_type: EventType.API_USAGE_COMPLETED,
            params: {
              api_name: 'Chat',
              model: 'test-model',
              input_tokens: 42,
              prompt: 'secret prompt text',
            },
            createdAt: '2024-01-01T10:00:00Z',
          },
        ]),
      )
      await renderLoaded()

      await userEvent.hover(
        screen.getByRole('button', { name: 'Additional Info' }),
      )

      const tooltip = await screen.findByRole('tooltip')
      expect(tooltip).toHaveTextContent('input_tokens: 42')
      expect(tooltip).not.toHaveTextContent('secret prompt text')
    })

    it('does not render info buttons when no additional info', async () => {
      vi.mocked(useCustomerEventsService().hasAdditionalInfo).mockReturnValue(
        false,
      )

      await renderLoaded()

      expect(
        screen.queryByRole('button', { name: 'Additional Info' }),
      ).not.toBeInTheDocument()
    })
  })

  describe('pagination', () => {
    const pagedResponse = (page?: number) =>
      makeEventsResponse(mockEventsResponse.events, { page, total: 20 })

    it.for([
      {
        workspaceBilling: true,
        rail: false,
        source: 'billingApi.getBillingEvents',
        mockReader: () =>
          vi
            .mocked(billingApi.getBillingEvents)
            .mockImplementation(async (params) => pagedResponse(params?.page)),
      },
      {
        workspaceBilling: true,
        rail: true,
        source: 'the SDK reader rail',
        mockReader: () =>
          mockBillingReadRail.readEvents.mockImplementation(async (params) => ({
            status: 'ok',
            value: pagedResponse(params?.page),
          })),
      },
    ])(
      'requests the 1-based page picked in the paginator from $source',
      async ({ workspaceBilling, rail, mockReader }) => {
        const user = userEvent.setup()
        setWorkspaceBilling(workspaceBilling)
        mockBillingReadRail.enabled = rail
        const reader = mockReader()

        await renderLoaded()
        await user.click(screen.getByRole('button', { name: 'Page 3' }))

        await waitFor(() =>
          expect(reader).toHaveBeenLastCalledWith({ page: 3, limit: 7 }),
        )
        await user.click(screen.getByRole('button', { name: 'Previous' }))

        await waitFor(() =>
          expect(reader).toHaveBeenLastCalledWith({ page: 2, limit: 7 }),
        )
      },
    )
  })

  describe('billing events source', () => {
    it('uses billingApi.getBillingEvents on the workspace billing flow', async () => {
      await renderLoaded()

      expect(billingApi.getBillingEvents).toHaveBeenCalledWith({
        page: 1,
        limit: 7,
      })
    })

    it('discards a stale response when routing flips mid-fetch', async () => {
      const workspaceBilling = ref(true)
      useBillingRouting().shouldUseWorkspaceBilling = computed(
        () => workspaceBilling.value,
      )
      let resolveStale!: (value: ReturnType<typeof makeEventsResponse>) => void
      vi.mocked(billingApi.getBillingEvents)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveStale = resolve
          }),
        )
        .mockResolvedValue(
          makeEventsResponse([
            {
              event_id: 'workspace-1',
              event_type: EventType.API_USAGE_COMPLETED,
              params: { api_name: 'WorkspaceAPI', model: 'workspace-model' },
              createdAt: '2024-02-01T10:00:00Z',
            },
          ]),
        )

      renderComponent()

      workspaceBilling.value = false
      await nextTick()
      workspaceBilling.value = true
      await waitFor(() => {
        expect(screen.getByText('WorkspaceAPI')).toBeInTheDocument()
      })

      resolveStale(
        makeEventsResponse([
          {
            event_id: 'stale-1',
            event_type: EventType.API_USAGE_COMPLETED,
            params: { api_name: 'StaleAPI', model: 'stale-model' },
            createdAt: '2024-01-01T10:00:00Z',
          },
        ]),
      )

      await flushMicrotasks()

      expect(screen.getByText('WorkspaceAPI')).toBeInTheDocument()
      expect(screen.queryByText('StaleAPI')).not.toBeInTheDocument()
    })

    it('runs top-up completion telemetry for a superseded response', async () => {
      const workspaceBilling = ref(true)
      useBillingRouting().shouldUseWorkspaceBilling = computed(
        () => workspaceBilling.value,
      )
      mockPendingTopup.consumeCompletedTopup.mockReturnValue({
        startedAtMs: Date.now(),
      })
      let resolveStale!: (value: ReturnType<typeof makeEventsResponse>) => void
      vi.mocked(billingApi.getBillingEvents)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveStale = resolve
          }),
        )
        .mockResolvedValue(
          makeEventsResponse([
            {
              event_id: 'workspace-1',
              event_type: EventType.API_USAGE_COMPLETED,
              params: { api_name: 'WorkspaceAPI', model: 'workspace-model' },
              createdAt: '2024-02-01T10:00:00Z',
            },
          ]),
        )

      renderComponent()

      workspaceBilling.value = false
      await nextTick()
      workspaceBilling.value = true
      await waitFor(() => {
        expect(screen.getByText('WorkspaceAPI')).toBeInTheDocument()
      })

      const staleResponse = makeEventsResponse([
        {
          event_id: 'stale-1',
          event_type: EventType.CREDIT_ADDED,
          params: { amount: 1000 },
          createdAt: '2024-01-01T10:00:00Z',
        },
      ])
      resolveStale(staleResponse)

      await waitFor(() => {
        expect(mockPendingTopup.consumeCompletedTopup).toHaveBeenCalledWith(
          staleResponse.events,
        )
        expect(useTelemetry()?.trackApiCreditTopupSucceeded).toHaveBeenCalled()
      })
    })

    it.for([
      {
        name: 'a completed top-up closes as succeeded, measured from its start',
        completedTopup: { startedAtMs: CONFIRMED_AT_MS - 90_000 },
        expectedEvents: [
          [
            {
              operation: 'topup',
              stage: 'succeeded',
              outcome: 'success',
              duration_ms: 90_000,
            },
          ],
        ],
      },
      {
        name: 'no completed top-up reports nothing',
        completedTopup: null,
        expectedEvents: [],
      },
    ])(
      'reports top-up completion to the billing funnel: $name',
      async ({ completedTopup, expectedEvents }) => {
        vi.spyOn(Date, 'now').mockReturnValue(CONFIRMED_AT_MS)
        mockPendingTopup.consumeCompletedTopup.mockReturnValue(completedTopup)

        await renderLoaded()

        const telemetry = useTelemetry()
        assert.exists(telemetry)
        expect(vi.mocked(telemetry.trackBillingEvent).mock.calls).toEqual(
          expectedEvents,
        )
      },
    )

    it('skips top-up telemetry when no completion is pending', async () => {
      mockPendingTopup.consumeCompletedTopup.mockReturnValue(null)

      await renderLoaded()

      expect(mockPendingTopup.consumeCompletedTopup).toHaveBeenCalledWith(
        mockEventsResponse.events,
      )
      expect(
        useTelemetry()?.trackApiCreditTopupSucceeded,
      ).not.toHaveBeenCalled()
    })
  })

  describe('SDK reader rail', () => {
    const railResponse = makeEventsResponse(
      [
        {
          event_id: 'rail-1',
          event_type: EventType.API_USAGE_COMPLETED,
          params: { api_name: 'RailAPI', model: 'rail-model' },
          createdAt: '2024-03-01T10:00:00Z',
        },
      ],
      { total: 20 },
    )

    const readers = {
      workspaceApi: () => billingApi.getBillingEvents,
      rail: () => mockBillingReadRail.readEvents,
    }

    function onTheRail(
      result: Awaited<ReturnType<BillingReadRail['readEvents']>> = {
        status: 'ok',
        value: railResponse,
      },
    ) {
      setWorkspaceBilling(true)
      mockBillingReadRail.enabled = true
      mockBillingReadRail.readEvents.mockResolvedValue(result)
    }

    it.for([
      { workspaceBilling: true, rail: false, serves: 'workspaceApi' },
      { workspaceBilling: true, rail: true, serves: 'rail' },
    ] as const)(
      'serves the page from $serves with workspaceBilling=$workspaceBilling rail=$rail',
      async ({ workspaceBilling, rail, serves }) => {
        setWorkspaceBilling(workspaceBilling)
        mockBillingReadRail.enabled = rail

        await renderLoaded()

        expect(readers[serves]()).toHaveBeenCalledWith({ page: 1, limit: 7 })
        for (const [name, reader] of Object.entries(readers)) {
          if (name !== serves) expect(reader()).not.toHaveBeenCalled()
        }
      },
    )

    it('renders the reader page', async () => {
      onTheRail()

      await renderLoaded()

      expect(screen.getByText('RailAPI')).toBeInTheDocument()
      expect(screen.getByText(/rail-model/)).toBeInTheDocument()
    })

    it('publishes nothing and reports nothing when the read is superseded', async () => {
      onTheRail({ status: 'error', code: 'SUPERSEDED' })

      await renderLoaded()

      expect(screen.queryByText('RailAPI')).not.toBeInTheDocument()
      expect(
        screen.queryByText('Failed to load activity. Please try again.'),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText(
          'Something went wrong while loading activity. Please refresh and try again.',
        ),
      ).not.toBeInTheDocument()
    })

    // The billing-mode watcher is the only thing that reloads this table, so a
    // switch between two workspaces on the same mode leaves it mounted. A read
    // superseded by that switch must not leave the previous workspace's events
    // on screen.
    it('drops the rendered rows when a later read is superseded', async () => {
      const user = userEvent.setup()
      onTheRail()

      await renderLoaded()
      expect(screen.getByText('RailAPI')).toBeInTheDocument()

      mockBillingReadRail.readEvents.mockResolvedValue({
        status: 'error',
        code: 'SUPERSEDED',
      })
      await user.click(screen.getByRole('button', { name: 'Next' }))

      await waitFor(() => {
        expect(screen.queryByText('RailAPI')).not.toBeInTheDocument()
      })
      expect(
        screen.queryByText(
          'Something went wrong while loading activity. Please refresh and try again.',
        ),
      ).not.toBeInTheDocument()
    })

    // The superseded branch only covers a switch that races an in-flight read.
    // With nothing in flight, nothing reloaded this table at all and the rows
    // of the workspace being left stayed on screen.
    it('reloads and drops the rows when the active workspace changes', async () => {
      onTheRail()
      workspaceIdentity.activeWorkspaceId = 'ws-1'

      await renderLoaded()
      expect(screen.getByText('RailAPI')).toBeInTheDocument()

      mockBillingReadRail.readEvents.mockResolvedValue({
        status: 'ok',
        value: { events: [], page: 1, limit: 7, total: 0, totalPages: 0 },
      })
      workspaceIdentity.activeWorkspaceId = 'ws-2'

      await waitFor(() => {
        expect(screen.queryByText('RailAPI')).not.toBeInTheDocument()
      })
    })

    it('shows the localized fallback when the read fails', async () => {
      onTheRail({ status: 'error', code: 'REQUEST_FAILED', httpStatus: 500 })

      renderComponent()

      await waitFor(() => {
        expect(
          screen.getByText(
            'Something went wrong while loading activity. Please refresh and try again.',
          ),
        ).toBeInTheDocument()
      })
    })

    it('runs top-up completion telemetry off the reader page', async () => {
      onTheRail()
      mockPendingTopup.consumeCompletedTopup.mockReturnValue({
        startedAtMs: Date.now(),
      })

      await renderLoaded()

      expect(mockPendingTopup.consumeCompletedTopup).toHaveBeenCalledWith(
        railResponse.events,
      )
      expect(useTelemetry()?.trackApiCreditTopupSucceeded).toHaveBeenCalled()
    })
  })
})
