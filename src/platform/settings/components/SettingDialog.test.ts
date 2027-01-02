import type { NavGroupData } from '@comfyorg/design-system/lib/navigation/types'
import type { SettingDialogProps } from '@comfyorg/settings-core/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { Ref } from 'vue'

import { i18n } from '@/i18n'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import SettingDialog from './SettingDialog.vue'

const settingUiMocks = vi.hoisted(() => ({
  navGroups: null as unknown as Ref<NavGroupData[]>,
}))
const unifiedBillingSettingsEnabled = ref(false)
const defaultCategory = ref({
  key: 'workspace-allowlist',
  label: 'Allowlist',
  children: [],
})
const searchMocks = vi.hoisted(() => ({
  inSearch: null as unknown as Ref<boolean>,
  matchedNavItemKeys: null as unknown as Ref<Set<string>>,
  searchQuery: null as unknown as Ref<string>,
  searchResultsCategories: null as unknown as Ref<Set<string>>,
  handleSearch: vi.fn(),
}))

vi.mock<unknown>(
  import('@/platform/settings/composables/useSettingUI'),
  () => ({
    useSettingUI: () => ({
      defaultCategory,
      settingCategories: { value: [] },
      navGroups: settingUiMocks.navGroups,
      navSearchTerms: { value: {} },
      unifiedBillingSettingsEnabled,
      findCategoryByKey: (key: string) =>
        settingUiMocks.navGroups.value
          .flatMap(({ items }) => items)
          .find(({ id }) => id === key) ?? null,
      findPanelByKey: (key: string) => {
        const item = settingUiMocks.navGroups.value
          .flatMap(({ items }) => items)
          .find(({ id }) => id === key)
        return item
          ? {
              node: { key: item.id, label: item.label, children: [] },
              component: { template: `<div>${key} panel</div>` },
            }
          : null
      },
    }),
  }),
)

vi.mock<unknown>(
  import('@/platform/settings/composables/useSettingSearch'),
  () => ({
    useSettingSearch: () => ({
      searchQuery: searchMocks.searchQuery,
      inSearch: searchMocks.inSearch,
      searchResultsCategories: searchMocks.searchResultsCategories,
      matchedNavItemKeys: searchMocks.matchedNavItemKeys,
      handleSearch: searchMocks.handleSearch,
      getSearchResults: () => [],
    }),
  }),
)

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(
  import('@/platform/telemetry/searchQuery/useSearchQueryTracking'),
  () => ({
    useSearchQueryTracking: vi.fn(),
  }),
)

beforeEach(() => {
  const workspaceStore: ReturnType<typeof useTeamWorkspaceStore> & {
    activeWorkspaceId: string | null
  } = useTeamWorkspaceStore()
  workspaceStore.activeWorkspaceId = 'ws-acme'
  workspaceStore.$patch({
    workspaces: [
      {
        id: 'ws-acme',
        name: 'Acme Team',
        type: 'team',
        role: 'owner',
        created_at: '2026-01-01T00:00:00Z',
        joined_at: '2026-01-01T00:00:00Z',
        members: [],
        pendingInvites: [],
        membersLoaded: true,
        pendingInvitesLoaded: true,
      },
    ],
  })
  defaultCategory.value = {
    key: 'workspace-allowlist',
    label: 'Allowlist',
    children: [],
  }
  settingUiMocks.navGroups = ref([
    {
      title: 'Workspace',
      items: [
        {
          id: 'workspace',
          label: 'Workspace',
          icon: 'icon-[lucide--building-2]',
        },
        {
          id: 'workspace-allowlist',
          label: 'Allowlist',
          icon: 'icon-[lucide--list-checks]',
        },
      ],
    },
  ])
  unifiedBillingSettingsEnabled.value = false
  searchMocks.inSearch = ref(false)
  searchMocks.matchedNavItemKeys = ref(new Set<string>())
  searchMocks.searchQuery = ref('')
  searchMocks.searchResultsCategories = ref(new Set<string>())
  searchMocks.handleSearch = vi.fn()
})

function renderDialog({
  modal = false,
  props = {},
}: { modal?: boolean; props?: Partial<SettingDialogProps> } = {}) {
  return render(SettingDialog, {
    props: { onClose: vi.fn(), ...props },
    global: {
      plugins: [i18n],
      stubs: {
        ...(modal
          ? {}
          : {
              BaseModalLayout: {
                template: `
            <div>
              <slot name="leftPanel" />
              <slot name="header" />
              <div data-testid="panel-scroller">
                <slot name="content" />
              </div>
            </div>`,
              },
            }),
        NavItem: { template: '<button><slot /></button>' },
        NavTitle: true,
        SearchInput: {
          emits: ['search'],
          template:
            '<input aria-label="Search" @input="$emit(\'search\', $event.target.value)" />',
        },
        WorkspaceProfilePic: { template: '<div data-testid="ws-pic" />' },
      },
    },
  })
}

async function scrollPanelTo(scrollTop: number) {
  const scrollerHost = screen.getByTestId('panel-scroller')
  // oxlint-disable-next-line testing-library/no-node-access -- the capture wrapper is an unlabeled layout div; the test plants a nested scroller inside it, which no Testing Library query can address
  const wrapper = scrollerHost.firstElementChild as HTMLElement
  // oxlint-disable-next-line testing-library/no-node-access -- same fixture: reuse the planted scroller across calls within a test
  let nested = wrapper.querySelector<HTMLElement>('[data-nested-scroller]')
  if (!nested) {
    nested = document.createElement('div')
    nested.dataset.nestedScroller = ''
    wrapper.appendChild(nested)
  }
  nested.scrollTop = scrollTop
  await fireEvent.scroll(nested)
}

it.for([
  {
    state: 'off',
    enabled: false,
    variantClass: 'bg-secondary',
    iconClass: 'icon-[lucide--x]',
  },
  {
    state: 'on',
    enabled: true,
    variantClass: 'bg-transparent',
    iconClass: 'icon-[lucide--x]',
  },
])(
  'passes the $state close control through the settings modal',
  async ({ enabled, variantClass, iconClass }) => {
    unifiedBillingSettingsEnabled.value = enabled
    renderDialog({ modal: true })

    const close = screen.getByRole('button', { name: 'Close dialog' })
    expect(close).toHaveClass(variantClass)
    expect(close).toContainHTML(iconClass)
  },
)

it('falls back when the active navigation item becomes unavailable', async () => {
  renderDialog()
  expect(
    await screen.findByText('workspace-allowlist panel'),
  ).toBeInTheDocument()

  settingUiMocks.navGroups.value = [
    {
      title: 'Workspace',
      items: [
        {
          id: 'workspace',
          label: 'Workspace',
          icon: 'icon-[lucide--building-2]',
        },
      ],
    },
  ]
  await nextTick()

  expect(await screen.findByText('workspace panel')).toBeInTheDocument()
  expect(
    screen.queryByText('workspace-allowlist panel'),
  ).not.toBeInTheDocument()
})

it('navigates to a panel requested while the dialog is already open', async () => {
  defaultCategory.value = { key: 'workspace', label: 'Workspace', children: [] }
  searchMocks.inSearch.value = true
  searchMocks.searchQuery.value = 'allow'
  const onClose = vi.fn()
  const { rerender } = renderDialog({
    props: { onClose, defaultPanel: 'workspace', navigationRequestId: 1 },
  })
  expect(await screen.findByText('workspace panel')).toBeInTheDocument()

  await rerender({
    onClose,
    defaultPanel: 'workspace-allowlist',
    navigationRequestId: 2,
  })

  expect(
    await screen.findByText('workspace-allowlist panel'),
  ).toBeInTheDocument()
  expect(screen.queryByText('workspace panel')).not.toBeInTheDocument()
  expect(searchMocks.searchQuery.value).toBe('')
  expect(searchMocks.handleSearch).toHaveBeenCalledWith('', expect.anything())
})

it('navigates to a repeated panel request made after moving away in-dialog', async () => {
  defaultCategory.value = { key: 'workspace', label: 'Workspace', children: [] }
  const user = userEvent.setup()
  const onClose = vi.fn()
  const { rerender } = renderDialog({
    props: { onClose, defaultPanel: 'workspace', navigationRequestId: 1 },
  })
  expect(await screen.findByText('workspace panel')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Allowlist' }))
  expect(
    await screen.findByText('workspace-allowlist panel'),
  ).toBeInTheDocument()

  await rerender({ onClose, defaultPanel: 'workspace', navigationRequestId: 2 })

  expect(await screen.findByText('workspace panel')).toBeInTheDocument()
  expect(
    screen.queryByText('workspace-allowlist panel'),
  ).not.toBeInTheDocument()
})

it('ignores a requested panel that the current navigation does not offer', async () => {
  const onClose = vi.fn()
  const { rerender } = renderDialog({
    props: {
      onClose,
      defaultPanel: 'workspace-allowlist',
      navigationRequestId: 1,
    },
  })
  expect(
    await screen.findByText('workspace-allowlist panel'),
  ).toBeInTheDocument()

  await rerender({ onClose, defaultPanel: 'secrets', navigationRequestId: 2 })

  expect(
    await screen.findByText('workspace-allowlist panel'),
  ).toBeInTheDocument()
})

it('shows the workspace identity in the dialog header on workspace sections', async () => {
  renderDialog()

  expect(await screen.findByRole('heading', { name: 'Acme Team' })).toHaveClass(
    'text-base',
    'font-bold',
  )
  expect(screen.getByTestId('ws-pic')).toBeInTheDocument()
})

const mcpNavGroup: NavGroupData = {
  title: 'General',
  items: [
    { id: 'mcp', label: 'AI assistants (MCP)', icon: 'icon-[lucide--plug]' },
  ],
}

async function searchFor(query: string) {
  const user = userEvent.setup()
  renderDialog()
  searchMocks.inSearch.value = true
  searchMocks.searchQuery.value = query
  await user.type(screen.getByRole('textbox', { name: 'Search' }), query)
  expect(searchMocks.handleSearch).toHaveBeenLastCalledWith(
    query,
    expect.anything(),
  )
  searchMocks.handleSearch.mockClear()
  return user
}

it('reruns a search that found no page when a settings page appears', async () => {
  await searchFor('grok')

  settingUiMocks.navGroups.value = [
    ...settingUiMocks.navGroups.value,
    mcpNavGroup,
  ]
  await nextTick()

  expect(searchMocks.handleSearch).toHaveBeenCalledExactlyOnceWith(
    'grok',
    expect.arrayContaining([expect.objectContaining({ key: 'mcp' })]),
  )
})

it('keeps the page picked during a search when a settings page appears', async () => {
  const user = await searchFor('grok')
  await user.click(screen.getByRole('button', { name: 'Workspace' }))
  expect(await screen.findByText('workspace panel')).toBeInTheDocument()

  settingUiMocks.navGroups.value = [
    ...settingUiMocks.navGroups.value,
    mcpNavGroup,
  ]
  await nextTick()

  expect(searchMocks.handleSearch).not.toHaveBeenCalled()
  expect(screen.getByText('workspace panel')).toBeInTheDocument()
})

it('reruns a search that picked a page when a settings page appears', async () => {
  await searchFor('a')
  searchMocks.matchedNavItemKeys.value = new Set(['workspace-allowlist'])
  expect(
    await screen.findByText('workspace-allowlist panel'),
  ).toBeInTheDocument()

  settingUiMocks.navGroups.value = [
    ...settingUiMocks.navGroups.value,
    mcpNavGroup,
  ]
  await nextTick()

  expect(searchMocks.handleSearch).toHaveBeenCalledExactlyOnceWith(
    'a',
    expect.arrayContaining([expect.objectContaining({ key: 'mcp' })]),
  )
})

it('does not rerun search when the pages stay the same', async () => {
  await searchFor('grok')

  settingUiMocks.navGroups.value = settingUiMocks.navGroups.value.map(
    (group) => ({ ...group, items: [...group.items] }),
  )
  await nextTick()

  expect(searchMocks.handleSearch).not.toHaveBeenCalled()
})

it('leaves the dialog header empty outside workspace sections', async () => {
  defaultCategory.value = {
    key: 'comfy',
    label: 'Comfy',
    children: [],
  }
  settingUiMocks.navGroups.value = [
    {
      title: 'Comfy',
      items: [{ id: 'comfy', label: 'Comfy', icon: 'icon-[lucide--cog]' }],
    },
  ]

  renderDialog()

  await nextTick()
  expect(screen.queryByTestId('ws-pic')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('heading', { name: 'Acme Team' }),
  ).not.toBeInTheDocument()
})

it('collapses the header once the panel scrolls and restores it only at top', async () => {
  renderDialog()
  expect(
    await screen.findByRole('heading', { name: 'Acme Team' }),
  ).toBeInTheDocument()

  await scrollPanelTo(40)
  expect(
    screen.queryByRole('heading', { name: 'Acme Team' }),
  ).not.toBeInTheDocument()
  expect(screen.queryByTestId('ws-pic')).not.toBeInTheDocument()

  // Between the expand and collapse thresholds the header stays put, so a
  // marginally-scrollable panel cannot flip-flop it.
  await scrollPanelTo(10)
  expect(
    screen.queryByRole('heading', { name: 'Acme Team' }),
  ).not.toBeInTheDocument()

  await scrollPanelTo(0)
  expect(
    await screen.findByRole('heading', { name: 'Acme Team' }),
  ).toBeInTheDocument()
  expect(screen.getByTestId('ws-pic')).toBeInTheDocument()
})

it('restores the collapsed header when switching sections', async () => {
  renderDialog()
  expect(
    await screen.findByRole('heading', { name: 'Acme Team' }),
  ).toBeInTheDocument()

  await scrollPanelTo(40)
  expect(
    screen.queryByRole('heading', { name: 'Acme Team' }),
  ).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Workspace' }))

  expect(await screen.findByText('workspace panel')).toBeInTheDocument()
  expect(
    await screen.findByRole('heading', { name: 'Acme Team' }),
  ).toBeInTheDocument()
})

it('reports a failed balance read from the Credits section once instead of leaving it unhandled', async () => {
  const failure = new Error('Balance temporarily unavailable')
  const billing = useBillingContext()
  vi.mocked(billing.fetchBalance).mockRejectedValueOnce(failure)
  vi.mocked(useBillingContext).mockReturnValue(billing)
  settingUiMocks.navGroups.value = [
    {
      title: 'Workspace',
      items: [
        {
          id: 'workspace-allowlist',
          label: 'Allowlist',
          icon: 'icon-[lucide--list-checks]',
        },
        { id: 'credits', label: 'Credits', icon: 'icon-[lucide--coins]' },
      ],
    },
  ]
  renderDialog()

  await userEvent.click(screen.getByRole('button', { name: 'Credits' }))

  await vi.waitFor(() =>
    expect(reportError).toHaveBeenCalledWith(failure, {
      surface: 'billing',
      errorType: 'error_refreshing_balance',
      level: 'warning',
    }),
  )
  expect(reportError).toHaveBeenCalledOnce()
})
