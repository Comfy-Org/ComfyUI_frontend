import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useToast } from '@/components/ui/toast/toastStore'
import { useWorkspaceDialogs } from '@/platform/account/composables/useWorkspaceDialogs'
import { getActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, ref } from 'vue'
import type { App } from 'vue'
import { createI18n } from 'vue-i18n'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { BillingSubscriptionStatus } from '@comfyorg/billing-core'
import { useAccountUI } from '@/platform/account/composables/useAccountUI'
import type {
  WorkspacePendingInvite,
  WorkspaceMember,
} from '@/platform/workspace/stores/teamWorkspaceStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { describeServerFactGate } from '@/utils/__tests__/serverFactGate'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'

import {
  filterBySearch,
  sortMembers,
  sortPendingInvites,
  useMembersPanel,
} from '@/platform/account/composables/useMembersPanel'

function createMember(
  overrides: Partial<WorkspaceMember> = {},
): WorkspaceMember {
  return {
    id: 'member-1',
    name: 'Member One',
    email: 'member1@example.com',
    joinDate: new Date('2025-01-15'),
    role: 'member',
    isOriginalOwner: false,
    ...overrides,
  }
}

function createInvite(
  overrides: Partial<WorkspacePendingInvite> = {},
): WorkspacePendingInvite {
  return {
    id: 'invite-1',
    email: 'invitee@example.com',
    inviteDate: new Date('2025-03-01'),
    expiryDate: new Date('2025-04-01'),
    ...overrides,
  }
}

describe('sortMembers', () => {
  it('places owners before members', () => {
    const owner = createMember({ id: 'o', role: 'owner', name: 'Owner' })
    const member = createMember({ id: 'm', role: 'member', name: 'Member' })
    const result = sortMembers([member, owner], null)
    expect(result[0].id).toBe('o')
    expect(result[1].id).toBe('m')
  })

  it('places current user after owners but before others', () => {
    const owner = createMember({
      id: 'o',
      role: 'owner',
      email: 'boss@test.com',
      joinDate: new Date('2025-03-01'),
    })
    const current = createMember({
      id: 'me',
      role: 'member',
      email: 'me@test.com',
      joinDate: new Date('2025-02-01'),
    })
    const other = createMember({
      id: 'other',
      role: 'member',
      email: 'other@test.com',
      joinDate: new Date('2025-01-01'),
    })

    const result = sortMembers([other, current, owner], 'me@test.com')
    expect(result.map((m) => m.id)).toEqual(['o', 'me', 'other'])
  })

  it('sorts remaining members newest first', () => {
    const early = createMember({
      id: 'early',
      joinDate: new Date('2025-01-01'),
    })
    const late = createMember({
      id: 'late',
      joinDate: new Date('2025-06-01'),
    })
    const result = sortMembers([early, late], null)
    expect(result[0].id).toBe('late')
    expect(result[1].id).toBe('early')
  })

  it('does not mutate the input array', () => {
    const members = [
      createMember({ id: 'b', joinDate: new Date('2025-06-01') }),
      createMember({ id: 'a', joinDate: new Date('2025-01-01') }),
    ]
    const original = [...members]
    sortMembers(members, null)
    expect(members).toEqual(original)
  })

  it('pins the original owner before other owners', () => {
    const creator = createMember({
      id: 'creator',
      role: 'owner',
      email: 'creator@test.com',
      joinDate: new Date('2025-01-01'),
    })
    const promoted = createMember({
      id: 'promoted',
      role: 'owner',
      email: 'me@test.com',
      joinDate: new Date('2025-02-01'),
    })
    const member = createMember({
      id: 'm',
      role: 'member',
      email: 'other@test.com',
      joinDate: new Date('2025-03-01'),
    })

    const result = sortMembers(
      [member, promoted, creator],
      'me@test.com',
      'creator',
    )
    expect(result.map((m) => m.id)).toEqual(['creator', 'promoted', 'm'])
  })
})

describe('filterBySearch', () => {
  const alice = createMember({
    id: '1',
    name: 'Alice',
    email: 'alice@example.com',
  })
  const bob = createMember({
    id: '2',
    name: 'Bob',
    email: 'bob@example.com',
  })

  it('returns all items when query is empty', () => {
    expect(filterBySearch([alice, bob], '')).toEqual([alice, bob])
  })

  it('filters by name (case-insensitive)', () => {
    const result = filterBySearch([alice, bob], 'alice')
    expect(result).toEqual([alice])
  })

  it('filters by email', () => {
    const result = filterBySearch([alice, bob], 'bob@')
    expect(result).toEqual([bob])
  })

  it('filters pending invites by email only', () => {
    const inv1 = createInvite({ id: 'i1', email: 'alice@test.com' })
    const inv2 = createInvite({ id: 'i2', email: 'bob@test.com' })
    const result = filterBySearch([inv1, inv2], 'alice')
    expect(result).toEqual([inv1])
  })
})

describe('sortPendingInvites', () => {
  it('sorts by inviteDate descending by default', () => {
    const early = createInvite({
      id: 'e',
      inviteDate: new Date('2025-01-01'),
    })
    const late = createInvite({
      id: 'l',
      inviteDate: new Date('2025-06-01'),
    })
    const result = sortPendingInvites([early, late], 'inviteDate', 'desc')
    expect(result[0].id).toBe('l')
    expect(result[1].id).toBe('e')
  })

  it('sorts by expiryDate ascending', () => {
    const early = createInvite({
      id: 'e',
      expiryDate: new Date('2025-01-01'),
    })
    const late = createInvite({
      id: 'l',
      expiryDate: new Date('2025-06-01'),
    })
    const result = sortPendingInvites([early, late], 'expiryDate', 'asc')
    expect(result[0].id).toBe('e')
    expect(result[1].id).toBe('l')
  })

  it('does not mutate the input array', () => {
    const invites = [
      createInvite({
        id: 'b',
        inviteDate: new Date('2025-06-01'),
      }),
      createInvite({
        id: 'a',
        inviteDate: new Date('2025-01-01'),
      }),
    ]
    const original = [...invites]
    sortPendingInvites(invites, 'inviteDate', 'desc')
    expect(invites).toEqual(original)
  })
})

const {
  mockMaxSeats,
  mockOccupiedSeats,
  mockPermissions,
  mockUiConfig,
  mockCanAccessSubscriptionFeatures,
  mockIsInitialized,
  mockIsTeamPlan,
  mockSubscriptionStatus,
  mockWorkspaceRole,
  mockSubscription,
} = {
  mockMaxSeats: ref<number | null>(73),
  mockOccupiedSeats: ref<number | null>(0),
  mockPermissions: ref({
    canViewOtherMembers: true,
    canViewPendingInvites: true,
    canInviteMembers: true,
    canManageInvites: true,
    canManageMembers: true,
    canManageSubscription: true,
  }),
  mockUiConfig: ref({
    showMembersList: true,
    showPendingTab: true,
    showSearch: true,
    showRoleColumn: true,
    showCreditsColumn: false,
    membersGridCols: 'grid-cols-[50%_40%_10%]',
    pendingGridCols: 'grid-cols-[50%_20%_20%_10%]',
    headerGridCols: 'grid-cols-[50%_40%_10%]',
    workspaceMenuAction: 'delete',
    workspaceMenuDisabledTooltip: null as string | null,
  }),
  mockCanAccessSubscriptionFeatures: ref(true),
  mockIsInitialized: ref(true),
  mockIsTeamPlan: ref(true),
  mockSubscriptionStatus: ref<BillingSubscriptionStatus | null>('active'),
  mockWorkspaceRole: ref<'owner' | 'member'>('owner'),
  mockSubscription: ref<
    | (Pick<SubscriptionInfo, 'tier' | 'isCancelled'> &
        Partial<Pick<SubscriptionInfo, 'endDate'>>)
    | null
  >({ tier: 'PRO', isCancelled: false }),
}

let workspaceStore: ReturnType<typeof useTeamWorkspaceStore> & {
  activeWorkspaceId: string | null
}
let workspaceType: 'personal' | 'team' = 'personal'
let workspaceMembers: WorkspaceMember[] = []
let workspacePendingInvites: WorkspacePendingInvite[] = []
let workspaceMembersLoaded = true

function updateWorkspaceStore() {
  workspaceStore.workspaces = [
    {
      id: 'workspace-one',
      name: 'Test workspace',
      type: workspaceType,
      role: 'owner',
      created_at: '2025-01-01',
      joined_at: '2025-01-01',
      subscription_tier: workspaceType === 'team' ? 'PRO' : 'FREE',
      members: workspaceMembers,
      pendingInvites: workspacePendingInvites,
      membersLoaded: workspaceMembersLoaded,
      pendingInvitesLoaded: true,
    },
  ]
  workspaceStore.activeWorkspaceId = 'workspace-one'
}

const mockActiveWorkspace = {
  set value(workspace: { type: 'personal' | 'team' } | null) {
    if (!workspace) {
      workspaceStore.workspaces = []
      workspaceStore.activeWorkspaceId = null
      return
    }
    workspaceType = workspace.type
    updateWorkspaceStore()
  },
}

const mockMembers = {
  set value(members: WorkspaceMember[]) {
    workspaceMembers = members
    updateWorkspaceStore()
  },
}

const mockPendingInvites = {
  set value(pendingInvites: WorkspacePendingInvite[]) {
    workspacePendingInvites = pendingInvites
    updateWorkspaceStore()
  },
}

function setOriginalOwner(id = 'creator-1') {
  mockMembers.value = [
    createMember({ id, role: 'owner', isOriginalOwner: true }),
  ]
}

vi.mock(import('@/platform/account/composables/useAccountUI'))

const mockDistribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => mockDistribution)

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/services/dialogService'))
vi.mock(import('@/platform/account/composables/useWorkspaceDialogs'))

vi.mock(import('@/composables/useFeatureFlags'))
describe('useMembersPanel', () => {
  const apps: App<Element>[] = []
  let pinia: Pinia

  beforeEach(() => {
    const workspaceUI = vi.mocked(useAccountUI())
    const defaultPermissions = workspaceUI.permissions.value
    workspaceUI.permissions = computed(() => ({
      ...defaultPermissions,
      ...mockPermissions.value,
      canManageSubscription: receiveServerFact(
        'can_manage_subscription',
        mockPermissions.value.canManageSubscription,
      ),
    }))
    const defaultUiConfig = workspaceUI.uiConfig.value
    workspaceUI.uiConfig = computed(() => ({
      ...defaultUiConfig,
      ...mockUiConfig.value,
      workspaceMenuAction:
        mockUiConfig.value.workspaceMenuAction === 'delete' ? 'delete' : null,
    }))
    workspaceUI.workspaceRole = computed(() => mockWorkspaceRole.value)
    const billingContext = useBillingContext()
    billingContext.canAccessSubscriptionFeatures = computed(
      () => mockCanAccessSubscriptionFeatures.value,
    )
    billingContext.isInitialized = mockIsInitialized
    billingContext.isTeamPlan = computed(() => mockIsTeamPlan.value)
    billingContext.subscription = computed(() =>
      mockSubscription.value
        ? {
            isActive: true,
            duration: null,
            planSlug: null,
            scheduledChange: null,
            renewalDate: null,
            endDate: null,
            hasFunds: true,
            agentHasFunds: true,
            ...mockSubscription.value,
          }
        : null,
    )
    billingContext.subscriptionStatus = computed(
      () => mockSubscriptionStatus.value,
    )
    billingContext.maxSeats = computed(() => mockMaxSeats.value)
    billingContext.occupiedSeats = computed(() => mockOccupiedSeats.value)
    vi.mocked(billingContext.getMaxSeats).mockImplementation((tierKey) => {
      const seats: Record<string, number> = {
        free: 1,
        standard: 1,
        creator: 5,
        pro: 20,
      }
      return seats[tierKey] ?? 1
    })
    vi.mocked(useBillingContext).mockReturnValue(billingContext)
    useCurrentUser().userPhotoUrl = computed(() => null)
    useCurrentUser().userEmail = computed(() => 'owner@example.com')
    useCurrentUser().userDisplayName = computed(() => 'Owner User')
    pinia = getActivePinia()!
    workspaceStore = useTeamWorkspaceStore(pinia)
    vi.spyOn(workspaceStore, 'resendInvite')
    workspaceType = 'personal'
    workspaceMembers = []
    workspacePendingInvites = []
    workspaceMembersLoaded = true
    updateWorkspaceStore()
    vi.mocked(useFeatureFlags().flags).memberCreditLimitsEnabled = true
    mockMaxSeats.value = 73
    mockOccupiedSeats.value = 0
    mockCanAccessSubscriptionFeatures.value = true
    mockIsInitialized.value = true
    mockIsTeamPlan.value = true
    mockSubscriptionStatus.value = 'active'
    mockWorkspaceRole.value = 'owner'
    useBillingCapabilities().canManageMembers = computed(() =>
      receiveServerFact('can_manage_members', true),
    )
    useBillingCapabilities().canInviteMembers = computed(() =>
      receiveServerFact('can_invite_members', true),
    )
    mockSubscription.value = { tier: 'PRO', isCancelled: false }
    mockPermissions.value = {
      canViewOtherMembers: true,
      canViewPendingInvites: true,
      canInviteMembers: true,
      canManageInvites: true,
      canManageMembers: true,
      canManageSubscription: true,
    }
    mockUiConfig.value = {
      showMembersList: true,
      showPendingTab: true,
      showSearch: true,
      showRoleColumn: true,
      showCreditsColumn: false,
      membersGridCols: 'grid-cols-[50%_40%_10%]',
      pendingGridCols: 'grid-cols-[50%_20%_20%_10%]',
      headerGridCols: 'grid-cols-[50%_40%_10%]',
      workspaceMenuAction: 'delete',
      workspaceMenuDisabledTooltip: null,
    }
  })

  async function setup() {
    let result: ReturnType<typeof useMembersPanel> | undefined
    const app = createApp(
      defineComponent({
        setup() {
          result = useMembersPanel()
          return () => null
        },
      }),
    )
    app.use(pinia)
    app.use(createI18n({ legacy: false, locale: 'en', messages: { en: {} } }))
    app.mount(document.createElement('div'))
    apps.push(app)
    if (!result) throw new Error('members panel not initialized')
    return result
  }

  afterEach(() => {
    for (const app of apps.splice(0)) app.unmount()
  })

  describe('team plan detection', () => {
    it('is on the team plan when billing reports an active Team plan', async () => {
      const panel = await setup()
      expect(panel.hasTeamPlan.value).toBe(true)
      expect(panel.isOnTeamPlan.value).toBe(true)
    })

    it('is off the team plan when billing reports a personal plan', async () => {
      mockIsTeamPlan.value = false
      const panel = await setup()
      expect(panel.isOnTeamPlan.value).toBe(false)
    })

    it('is off the team plan when the subscription is inactive', async () => {
      mockCanAccessSubscriptionFeatures.value = false
      const panel = await setup()
      expect(panel.isOnTeamPlan.value).toBe(false)
    })

    it('enables Team member capabilities over personal workspace defaults', async () => {
      mockPermissions.value = {
        ...mockPermissions.value,
        canViewOtherMembers: false,
        canViewPendingInvites: false,
        canInviteMembers: false,
        canManageInvites: false,
        canManageMembers: false,
      }
      mockUiConfig.value = {
        ...mockUiConfig.value,
        showMembersList: false,
        showPendingTab: false,
        showSearch: false,
        showRoleColumn: false,
        membersGridCols: 'grid-cols-1',
        headerGridCols: 'grid-cols-1',
      }

      const panel = await setup()

      expect(panel.permissions.value.canInviteMembers).toBe(true)
      expect(panel.permissions.value.canManageMembers).toBe(true)
      expect(panel.uiConfig.value.showMembersList).toBe(true)
      expect(panel.uiConfig.value.showPendingTab).toBe(true)
      expect(panel.uiConfig.value.showRoleColumn).toBe(true)
    })

    it.for([
      { canManage: true, maxSeats: 1, status: 'active' as const },
      { canManage: true, maxSeats: 1, status: 'ended' as const },
      { canManage: false, maxSeats: 73, status: 'active' as const },
      { canManage: false, maxSeats: 73, status: 'ended' as const },
    ])(
      'renders a successful roster with $canManage management, $maxSeats seats and $status status',
      async ({ canManage, maxSeats, status }) => {
        useBillingCapabilities().canManageMembers = computed(() =>
          receiveServerFact('can_manage_members', canManage),
        )
        mockMaxSeats.value = maxSeats
        mockSubscriptionStatus.value = status
        mockMembers.value = [createMember(), createMember({ id: 'member-2' })]
        mockPendingInvites.value = [createInvite()]

        const panel = await setup()

        expect(panel.permissions.value.canViewOtherMembers).toBe(true)
        expect(panel.permissions.value.canViewPendingInvites).toBe(canManage)
        expect(panel.uiConfig.value.showMembersList).toBe(true)
        expect(panel.uiConfig.value.showPendingTab).toBe(canManage)
        expect(panel.uiConfig.value.showRoleColumn).toBe(true)
        expect(panel.showSearch.value).toBe(true)
        expect(panel.showViewTabs.value).toBe(canManage)
        expect(panel.memberMenuItems(createMember()).length > 0).toBe(canManage)
      },
    )

    it.for([false, true])(
      'uses read readiness for roster visibility (members loaded: %s)',
      async (loaded) => {
        workspaceType = 'personal'
        updateWorkspaceStore()
        workspaceStore.workspaces[0] = {
          ...workspaceStore.workspaces[0],
          membersLoaded: loaded,
        }
        useBillingCapabilities().canManageMembers = computed(() =>
          receiveServerFact('can_manage_members', false),
        )
        const panel = await setup()

        expect(panel.permissions.value.canViewOtherMembers).toBe(loaded)
        expect(panel.uiConfig.value.showMembersList).toBe(loaded)
        expect(panel.showSearch.value).toBe(false)
      },
    )

    it.for([false, true])(
      'keeps pending invitations available independently of personal roster readiness (loaded: %s)',
      async (loaded) => {
        mockMembers.value = [
          createMember({ role: 'owner', email: 'owner@example.com' }),
        ]
        mockPendingInvites.value = [createInvite()]
        workspaceStore.workspaces[0] = {
          ...workspaceStore.workspaces[0],
          membersLoaded: loaded,
        }
        const panel = await setup()

        expect(panel.uiConfig.value.showMembersList).toBe(false)
        expect(panel.permissions.value.canViewPendingInvites).toBe(true)
        expect(panel.uiConfig.value.showPendingTab).toBe(true)
        expect(panel.showViewTabs.value).toBe(true)
      },
    )

    it('keeps a successful personal single-member roster minimal regardless of seats or management', async () => {
      workspaceType = 'personal'
      mockMembers.value = [
        createMember({ role: 'owner', email: 'owner@example.com' }),
      ]
      mockMaxSeats.value = 73
      useBillingCapabilities().canManageMembers = computed(() =>
        receiveServerFact('can_manage_members', true),
      )
      const panel = await setup()

      expect(panel.permissions.value.canViewOtherMembers).toBe(true)
      expect(panel.uiConfig.value.showMembersList).toBe(false)
      expect(panel.uiConfig.value.showRoleColumn).toBe(false)
      expect(panel.showSearch.value).toBe(false)
      expect(panel.showViewTabs.value).toBe(false)
    })

    it('preserves the credit column layout for a Team owner', async () => {
      mockUiConfig.value = {
        ...mockUiConfig.value,
        showCreditsColumn: true,
        membersGridCols: 'grid-cols-[38%_18%_30%_14%]',
        headerGridCols: 'grid-cols-[38%_18%_30%_14%]',
      }

      const panel = await setup()

      expect(panel.uiConfig.value.showCreditsColumn).toBe(true)
      expect(panel.uiConfig.value.membersGridCols).toBe(
        'grid-cols-[38%_18%_30%_14%]',
      )
      expect(panel.uiConfig.value.headerGridCols).toBe(
        'grid-cols-[38%_18%_30%_14%]',
      )
    })

    it('uses the single-user member layout for a personal plan', async () => {
      mockMembers.value = [
        createMember({ role: 'owner', email: 'owner@example.com' }),
      ]
      useBillingCapabilities().canManageMembers = computed(() =>
        receiveServerFact('can_manage_members', false),
      )
      useBillingCapabilities().canInviteMembers = computed(() =>
        receiveServerFact('can_invite_members', false),
      )
      mockIsTeamPlan.value = false
      mockMaxSeats.value = 1

      const panel = await setup()

      expect(panel.permissions.value.canInviteMembers).toBe(false)
      expect(panel.uiConfig.value.showMembersList).toBe(false)
      expect(panel.uiConfig.value.showPendingTab).toBe(false)
      expect(panel.uiConfig.value.membersGridCols).toBe('grid-cols-1')
    })

    it('enables member management from backend capacity regardless of tier', async () => {
      mockIsTeamPlan.value = false
      mockSubscription.value = { tier: 'CREATOR', isCancelled: false }
      const panel = await setup()
      expect(panel.maxSeats.value).toBe(73)
      expect(panel.permissions.value.canInviteMembers).toBe(true)
      expect(panel.uiConfig.value.showMembersList).toBe(true)
    })
  })

  describe('personalWorkspaceMember', () => {
    it('uses current user info', async () => {
      const panel = await setup()
      expect(panel.personalWorkspaceMember.value).toMatchObject({
        id: 'self',
        name: 'Owner User',
        email: 'owner@example.com',
        role: 'owner',
      })
    })
  })

  describe('isCurrentUser', () => {
    it('matches by email (case-insensitive)', async () => {
      const panel = await setup()
      const member = createMember({ email: 'OWNER@EXAMPLE.COM' })
      expect(panel.isCurrentUser(member)).toBe(true)
    })

    it('returns false for other users', async () => {
      const panel = await setup()
      const member = createMember({ email: 'other@example.com' })
      expect(panel.isCurrentUser(member)).toBe(false)
    })
  })

  describe('filteredMembers', () => {
    it('filters and sorts members based on searchQuery', async () => {
      const alice = createMember({
        id: '1',
        name: 'Alice',
        email: 'alice@example.com',
      })
      const bob = createMember({
        id: '2',
        name: 'Bob',
        email: 'bob@example.com',
      })
      mockMembers.value = [alice, bob]
      const panel = await setup()

      panel.searchQuery.value = 'alice'
      expect(panel.filteredMembers.value).toHaveLength(1)
      expect(panel.filteredMembers.value[0].name).toBe('Alice')
    })

    it('keeps the members order when the Pending sort changes', async () => {
      const founder = createMember({
        id: 'founder',
        email: 'founder@example.com',
        role: 'owner',
        isOriginalOwner: true,
      })
      const coOwner = createMember({
        id: 'co-owner',
        email: 'co@example.com',
        role: 'owner',
      })
      const member = createMember({
        id: 'member',
        email: 'member@example.com',
        role: 'member',
      })
      mockMembers.value = [member, coOwner, founder]
      const panel = await setup()
      const before = panel.filteredMembers.value.map((m) => m.id)

      panel.toggleSort('inviteDate')
      expect(panel.sortDirection.value).toBe('asc')

      expect(panel.filteredMembers.value.map((m) => m.id)).toEqual(before)
      expect(before).toEqual(['founder', 'co-owner', 'member'])
    })
  })

  describe('toggleSort', () => {
    it('changes sortField and resets to desc', async () => {
      const panel = await setup()
      panel.toggleSort('expiryDate')
      expect(panel.sortField.value).toBe('expiryDate')
      expect(panel.sortDirection.value).toBe('desc')
    })

    it('toggles direction when same field', async () => {
      const panel = await setup()
      panel.toggleSort('inviteDate')
      expect(panel.sortDirection.value).toBe('asc')
      panel.toggleSort('inviteDate')
      expect(panel.sortDirection.value).toBe('desc')
    })
  })

  describe('handleResendInvite', () => {
    it('resends the invite and shows a success toast', async () => {
      vi.mocked(workspaceStore.resendInvite).mockResolvedValue(
        createInvite({ id: 'inv-1' }),
      )
      const panel = await setup()
      await panel.handleResendInvite(createInvite({ id: 'inv-1' }))
      expect(workspaceStore.resendInvite).toHaveBeenCalledWith('inv-1')
      expect(useToast().success).toHaveBeenCalledWith(
        'workspacePanel.toast.inviteResent',
        { duration: 2000 },
      )
    })

    it('shows error toast on failure', async () => {
      vi.mocked(workspaceStore.resendInvite).mockRejectedValue(
        new Error('fail'),
      )
      const panel = await setup()
      await panel.handleResendInvite(createInvite({ id: 'inv-1' }))
      expect(useToast().error).toHaveBeenCalledWith(
        'workspacePanel.toast.inviteResendFailed',
      )
    })
  })

  describe('handleRevokeInvite', () => {
    it('calls showRevokeInviteDialog', async () => {
      const panel = await setup()
      panel.handleRevokeInvite(createInvite({ id: 'inv-42' }))
      expect(useWorkspaceDialogs().showRevokeInviteDialog).toHaveBeenCalledWith(
        'inv-42',
      )
    })
  })

  describe('handleRemoveMember', () => {
    it('calls showRemoveMemberDialog', async () => {
      const panel = await setup()
      panel.handleRemoveMember(createMember({ id: 'mem-7' }))
      expect(useWorkspaceDialogs().showRemoveMemberDialog).toHaveBeenCalledWith(
        'mem-7',
      )
    })
  })

  describe('handleChangeRole', () => {
    it('opens the change-role dialog when promoting a member', async () => {
      const panel = await setup()
      panel.handleChangeRole(
        createMember({ id: 'mem-7', name: 'Jane', role: 'member' }),
        'owner',
      )
      expect(
        useWorkspaceDialogs().showChangeMemberRoleDialog,
      ).toHaveBeenCalledWith({
        memberId: 'mem-7',
        memberName: 'Jane',
        targetRole: 'owner',
      })
    })

    it('opens the change-role dialog when demoting an owner', async () => {
      const panel = await setup()
      panel.handleChangeRole(
        createMember({ id: 'own-2', name: 'Jane', role: 'owner' }),
        'member',
      )
      expect(
        useWorkspaceDialogs().showChangeMemberRoleDialog,
      ).toHaveBeenCalledWith({
        memberId: 'own-2',
        memberName: 'Jane',
        targetRole: 'member',
      })
    })

    it.for([
      { case: 'empty', name: '' },
      { case: 'only whitespace', name: '  ' },
    ])(
      'identifies the member by email when the display name is $case',
      async ({ name }) => {
        const panel = await setup()
        panel.handleChangeRole(
          createMember({ name, email: 'jane@example.com', role: 'member' }),
          'owner',
        )
        expect(
          useWorkspaceDialogs().showChangeMemberRoleDialog,
        ).toHaveBeenCalledWith(
          expect.objectContaining({ memberName: 'jane@example.com' }),
        )
      },
    )

    it('is a no-op when the member already has the target role', async () => {
      const panel = await setup()
      panel.handleChangeRole(createMember({ role: 'member' }), 'member')
      expect(
        useWorkspaceDialogs().showChangeMemberRoleDialog,
      ).not.toHaveBeenCalled()
    })
  })

  describe('Workspace admin menu item', () => {
    const adminItem = (
      panel: Awaited<ReturnType<typeof setup>>,
      member: WorkspaceMember,
    ) =>
      panel
        .memberMenuItems(member)
        .find(
          (i) =>
            typeof i.label === 'string' && i.label.includes('WorkspaceAdmin'),
        )

    it.for([false, undefined])(
      'is hidden when the member fact is %s',
      async (fact) => {
        const panel = await setup()
        const member = createMember({ canGrantWorkspaceAdmin: fact })
        expect(adminItem(panel, member)).toBeUndefined()
        panel.handleSetWorkspaceAdmin(member)
        expect(
          useWorkspaceDialogs().showWorkspaceAdminDialog,
        ).not.toHaveBeenCalled()
      },
    )

    it('offers Make Workspace admin when the fact is true', async () => {
      const panel = await setup()
      const member = createMember({
        id: 'mem-7',
        name: 'Jane',
        canGrantWorkspaceAdmin: true,
      })
      const item = adminItem(panel, member)
      expect(item?.label).toBe(
        'workspacePanel.members.actions.makeWorkspaceAdmin',
      )

      item?.command?.({ originalEvent: new Event('click'), item })
      expect(
        useWorkspaceDialogs().showWorkspaceAdminDialog,
      ).toHaveBeenCalledWith({
        memberId: 'mem-7',
        memberName: 'Jane',
        grant: true,
      })
    })

    it('offers Remove Workspace admin for an existing admin', async () => {
      const panel = await setup()
      const member = createMember({
        id: 'mem-7',
        workspaceAdmin: true,
        canGrantWorkspaceAdmin: true,
      })
      const item = adminItem(panel, member)
      expect(item?.label).toBe(
        'workspacePanel.members.actions.removeWorkspaceAdmin',
      )

      item?.command?.({ originalEvent: new Event('click'), item })
      expect(
        useWorkspaceDialogs().showWorkspaceAdminDialog,
      ).toHaveBeenCalledWith(expect.objectContaining({ grant: false }))
    })
  })

  describe('memberMenuItems', () => {
    const actionable = (overrides: Partial<WorkspaceMember> = {}) =>
      createMember({ canChangeRole: true, canRemove: true, ...overrides })

    it('keeps Workspace admin and credit limit actions without role or removal', async () => {
      const panel = await setup()
      const items = panel.memberMenuItems(
        createMember({
          role: 'member',
          canChangeRole: false,
          canRemove: false,
          canGrantWorkspaceAdmin: true,
        }),
      )

      expect(items.map((item) => item.label)).toEqual([
        'workspacePanel.members.actions.makeWorkspaceAdmin',
        'workspacePanel.members.actions.setCreditLimit',
      ])
    })

    it.for([
      {
        case: 'refused both',
        caps: { canChangeRole: false, canRemove: false },
        expected: [],
      },
      {
        case: 'allowed only removal',
        caps: { canChangeRole: false, canRemove: true },
        expected: ['workspacePanel.members.actions.removeMember'],
      },
      { case: 'sent no capabilities', caps: {}, expected: [] },
    ])(
      'offers only what the server allows when it $case',
      async ({ caps, expected }) => {
        const panel = await setup()
        const items = panel.memberMenuItems(
          createMember({ role: 'owner', ...caps }),
        )

        expect(items.map((item) => item.label)).toEqual(expected)
      },
    )

    it('builds a Change role radio group with the current role selected', async () => {
      const panel = await setup()
      const items = panel.memberMenuItems(actionable({ role: 'member' }))

      expect(items.map((i) => i.label)).toEqual([
        'workspacePanel.members.actions.changeRole',
        'workspacePanel.members.actions.setCreditLimit',
        'workspacePanel.members.actions.removeMember',
      ])

      const roleGroup = items[0].radioGroup
      expect(roleGroup?.options.map((i) => i.label)).toEqual([
        'workspaceSwitcher.roleOwner',
        'workspaceSwitcher.roleMember',
      ])
      expect(roleGroup?.value).toBe('member')
    })

    it('omits Set credit limit for owner rows', async () => {
      const panel = await setup()
      const items = panel.memberMenuItems(actionable({ role: 'owner' }))
      const roleGroup = items[0].radioGroup

      expect(items.map((item) => item.label)).toEqual([
        'workspacePanel.members.actions.changeRole',
        'workspacePanel.members.actions.removeMember',
      ])
      expect(roleGroup?.value).toBe('owner')
    })

    it('routes submenu selection to the change-role dialog', async () => {
      const panel = await setup()
      const member = actionable({ id: 'mem-9', role: 'member' })
      const ownerItem = panel.memberMenuItems(member)[0].radioGroup?.options[0]

      ownerItem?.command()

      expect(
        useWorkspaceDialogs().showChangeMemberRoleDialog,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ memberId: 'mem-9', targetRole: 'owner' }),
      )
    })

    it('routes Remove member to the remove dialog', async () => {
      const panel = await setup()
      const member = actionable({ id: 'mem-9' })
      const removeItem = panel.memberMenuItems(member)[2]

      removeItem.command?.({
        originalEvent: new Event('click'),
        item: removeItem,
      })

      expect(useWorkspaceDialogs().showRemoveMemberDialog).toHaveBeenCalledWith(
        'mem-9',
      )
    })

    it('opens the credit-limit dialog with the member usage and cap', async () => {
      const panel = await setup()
      const member = actionable({
        id: 'mem-9',
        name: 'Jane',
        creditsUsedThisMonth: 645,
        monthlyCreditLimit: 3000,
      })
      const limitItem = panel.memberMenuItems(member)[1]

      limitItem.command?.({
        originalEvent: new Event('click'),
        item: limitItem,
      })

      expect(
        useWorkspaceDialogs().showSetMemberCreditLimitDialog,
      ).toHaveBeenCalledWith({
        memberId: 'mem-9',
        memberName: 'Jane',
        creditsUsed: 645,
        currentLimit: 3000,
      })
    })

    it('preserves unavailable usage and limit values for the dialog', async () => {
      const panel = await setup()
      const member = actionable({ id: 'mem-9', name: 'Jane' })
      const limitItem = panel.memberMenuItems(member)[1]

      limitItem.command?.({
        originalEvent: new Event('click'),
        item: limitItem,
      })

      expect(
        useWorkspaceDialogs().showSetMemberCreditLimitDialog,
      ).toHaveBeenCalledWith({
        memberId: 'mem-9',
        memberName: 'Jane',
        creditsUsed: undefined,
        currentLimit: undefined,
      })
    })

    it('returns no actions without member-management permission', async () => {
      mockWorkspaceRole.value = 'member'
      useBillingCapabilities().canManageMembers = computed(() =>
        receiveServerFact('can_manage_members', false),
      )
      const panel = await setup()

      expect(panel.memberMenuItems(actionable())).toEqual([])
    })

    it('returns no actions for the workspace creator', async () => {
      setOriginalOwner()
      const panel = await setup()
      const items = panel.memberMenuItems(
        actionable({ id: 'creator-1', role: 'owner' }),
      )

      expect(items).toEqual([])
    })

    it('omits the credit-limit action when the flag is disabled', async () => {
      vi.mocked(useFeatureFlags().flags).memberCreditLimitsEnabled = false
      const panel = await setup()

      expect(panel.memberMenuItems(actionable()).map((i) => i.label)).toEqual([
        'workspacePanel.members.actions.changeRole',
        'workspacePanel.members.actions.removeMember',
      ])
    })

    it('omits the credit-limit action under billing controls alone', async () => {
      vi.mocked(useFeatureFlags().flags).memberCreditLimitsEnabled = false
      vi.mocked(useFeatureFlags().flags).billingControlEnabled = true
      const panel = await setup()

      expect(panel.memberMenuItems(actionable()).map((i) => i.label)).toEqual([
        'workspacePanel.members.actions.changeRole',
        'workspacePanel.members.actions.removeMember',
      ])
    })

    it('keeps the creator menu hidden when the flag is disabled', async () => {
      vi.mocked(useFeatureFlags().flags).memberCreditLimitsEnabled = false
      setOriginalOwner()
      const panel = await setup()

      expect(
        panel.memberMenuItems(actionable({ id: 'creator-1', role: 'owner' })),
      ).toEqual([])
    })
  })

  describe('workspace menu placement', () => {
    it.for([
      { inHeader: false, shown: true },
      { inHeader: true, shown: false },
    ])(
      'keeps the menu in the Members controls: $shown (in header: $inHeader)',
      async ({ inHeader, shown }) => {
        vi.mocked(useAccountUI()).isWorkspaceMenuInHeader = computed(
          () => inHeader,
        )
        const panel = await setup()

        expect(panel.showWorkspaceMenu.value).toBe(shown)
      },
    )
  })

  describe('isOriginalOwner', () => {
    it('protects the matching creator in a personal workspace', async () => {
      setOriginalOwner()
      const panel = await setup()
      expect(panel.isOriginalOwner(createMember({ id: 'creator-1' }))).toBe(
        true,
      )
      expect(panel.isOriginalOwner(createMember({ id: 'other' }))).toBe(false)
    })

    it('treats an additional workspace creator as an ordinary owner', async () => {
      mockActiveWorkspace.value = { type: 'team' }
      setOriginalOwner()
      const panel = await setup()

      expect(panel.isOriginalOwner(createMember({ id: 'creator-1' }))).toBe(
        false,
      )
    })
  })

  describe('single-member visibility gating', () => {
    it('hides search and view tabs when the owner is alone', async () => {
      mockMembers.value = [
        createMember({ role: 'owner', email: 'owner@example.com' }),
      ]
      const panel = await setup()
      expect(panel.showSearch.value).toBe(false)
      expect(panel.showViewTabs.value).toBe(false)
    })

    it('shows search and view tabs with more than one member', async () => {
      mockMembers.value = [createMember(), createMember({ id: '2' })]
      const panel = await setup()
      expect(panel.showSearch.value).toBe(true)
      expect(panel.showViewTabs.value).toBe(true)
    })

    it('shows view tabs for a lone owner with pending invites', async () => {
      mockMembers.value = [
        createMember({ role: 'owner', email: 'owner@example.com' }),
      ]
      mockPendingInvites.value = [createInvite()]
      const panel = await setup()
      expect(panel.showViewTabs.value).toBe(true)
      expect(panel.showSearch.value).toBe(false)
    })

    it('shows search for >1 member regardless of tier', async () => {
      mockSubscription.value = { tier: 'STANDARD', isCancelled: false }
      mockMembers.value = [createMember(), createMember({ id: '2' })]
      const panel = await setup()
      expect(panel.showSearch.value).toBe(true)
      expect(panel.showViewTabs.value).toBe(true)
    })

    it('shows a successfully returned personal roster without management controls', async () => {
      useBillingCapabilities().canManageMembers = computed(() =>
        receiveServerFact('can_manage_members', false),
      )
      mockIsTeamPlan.value = false
      mockMaxSeats.value = 1
      mockMembers.value = [createMember(), createMember({ id: '2' })]
      const panel = await setup()
      expect(panel.showViewTabs.value).toBe(false)
      expect(panel.showSearch.value).toBe(true)
    })
  })

  describe('invite gating', () => {
    it('opens the invite dialog on an active team plan', async () => {
      const panel = await setup()
      panel.handleInviteMember()
      expect(useWorkspaceDialogs().showInviteMemberDialog).toHaveBeenCalled()
      expect(
        useWorkspaceDialogs().showInviteMemberUpsellDialog,
      ).not.toHaveBeenCalled()
    })

    it.for([
      { name: 'at capacity', maxSeats: 73, occupiedSeats: 73 },
      { name: 'seatless', maxSeats: 1, occupiedSeats: 1 },
      { name: 'seat limit loading', maxSeats: null, occupiedSeats: 0 },
      { name: 'occupancy loading', maxSeats: 73, occupiedSeats: null },
    ])(
      'uses the server invitation decision when $name',
      async ({ maxSeats, occupiedSeats }) => {
        mockMaxSeats.value = maxSeats
        mockOccupiedSeats.value = occupiedSeats
        const panel = await setup()
        expect(panel.showInviteButton.value).toBe(true)
        panel.handleInviteMember()
        expect(useWorkspaceDialogs().showInviteMemberDialog).toHaveBeenCalled()
        expect(
          useWorkspaceDialogs().showInviteMemberUpsellDialog,
        ).not.toHaveBeenCalled()
      },
    )

    it('treats a zero backend limit as unlimited', async () => {
      mockMaxSeats.value = 0
      mockOccupiedSeats.value = 1000
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(true)
    })

    it('keeps the invite button enabled from backend capacity without a team plan', async () => {
      mockIsTeamPlan.value = false
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(true)
    })

    it('keeps invites live while a cancellation is scheduled', async () => {
      mockSubscription.value = { tier: 'PRO', isCancelled: true }
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(true)
      expect(panel.permissions.value.canInviteMembers).toBe(true)
      panel.handleInviteMember()
      expect(useWorkspaceDialogs().showInviteMemberDialog).toHaveBeenCalled()
    })

    it('keeps invites live for an end-dated Enterprise plan still running', async () => {
      mockSubscription.value = {
        tier: 'ENTERPRISE',
        isCancelled: true,
        endDate: '2027-01-15T00:00:00Z',
      }
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(true)
      expect(panel.permissions.value.canInviteMembers).toBe(true)
      panel.handleInviteMember()
      expect(useWorkspaceDialogs().showInviteMemberDialog).toHaveBeenCalled()
    })

    it('hides denied invitations on an ended plan', async () => {
      mockSubscriptionStatus.value = 'ended'
      useBillingCapabilities().canInviteMembers = computed(() =>
        receiveServerFact('can_invite_members', false),
      )
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(true)
      expect(panel.showInviteButton.value).toBe(false)
      expect(panel.showInviteButton.value).toBe(false)
      panel.handleInviteMember()
      expect(
        useWorkspaceDialogs().showInviteMemberDialog,
      ).not.toHaveBeenCalled()
    })

    it('keeps the ended invite button hidden from members', async () => {
      mockSubscriptionStatus.value = 'ended'
      useBillingCapabilities().canInviteMembers = computed(() =>
        receiveServerFact('can_invite_members', false),
      )
      mockPermissions.value = {
        ...mockPermissions.value,
        canManageSubscription: false,
      }
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(false)
    })

    it('classifies an ended Enterprise plan as sales-managed', async () => {
      mockSubscriptionStatus.value = 'ended'
      mockSubscription.value = { tier: 'ENTERPRISE', isCancelled: false }
      const panel = await setup()
      expect(panel.isSalesManagedPlan.value).toBe(true)
    })

    // isSalesManagedTier()'s contract: an unrecognized tier is sales-managed,
    // so an ended unknown plan routes to Contact sales, never to the
    // self-serve Reactivate claim.
    it('classifies an ended unrecognized tier as sales-managed too', async () => {
      mockSubscriptionStatus.value = 'ended'
      mockSubscription.value = {
        tier: 'FUTURE_TIER' as never,
        isCancelled: false,
      }
      const panel = await setup()
      expect(panel.isSalesManagedPlan.value).toBe(true)
    })

    it('keeps a self-serve Pro plan off the sales-managed route', async () => {
      mockSubscriptionStatus.value = 'ended'
      mockSubscription.value = { tier: 'PRO', isCancelled: false }
      const panel = await setup()
      expect(panel.isSalesManagedPlan.value).toBe(false)
    })

    // The ended treatment is team-scoped: a lapsed personal subscription is
    // the upgrade banner's state, not "Your Team plan has ended".
    it('keeps a lapsed personal plan out of the team-ended treatment', async () => {
      mockIsTeamPlan.value = false
      mockMaxSeats.value = 1
      mockSubscriptionStatus.value = 'ended'
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(false)
    })

    // Enterprise deliberately fails the self-serve Team classifier
    // (enterprise_* slug, no team credit stop) — the ended treatment must
    // not depend on it, or production loses the banner and the
    // visible-disabled Invite for exactly the tier this exists for.
    it('keeps the ended treatment for Enterprise outside the Team classifier', async () => {
      mockIsTeamPlan.value = false
      mockSubscriptionStatus.value = 'ended'
      mockSubscription.value = { tier: 'ENTERPRISE', isCancelled: false }
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(true)
      expect(panel.isSalesManagedPlan.value).toBe(true)
    })

    it('keeps the ended treatment for an unrecognized tier outside it too', async () => {
      mockIsTeamPlan.value = false
      mockSubscriptionStatus.value = 'ended'
      mockSubscription.value = {
        tier: 'FUTURE_TIER' as never,
        isCancelled: false,
      }
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(true)
    })

    // A stale payload can still carry the pre-reconcile shape: canceled with
    // access already closed. It reads as ended, never as an unexplained
    // dead end.
    it('treats a cancelled plan whose access has closed as ended', async () => {
      mockSubscriptionStatus.value = 'canceled'
      mockCanAccessSubscriptionFeatures.value = false
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(true)
    })

    it('keeps a cancel-scheduled plan with live access un-ended', async () => {
      mockSubscriptionStatus.value = 'canceled'
      mockCanAccessSubscriptionFeatures.value = true
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(false)
    })

    it('routes a missing tier with member seats to sales', async () => {
      mockSubscriptionStatus.value = 'ended'
      mockSubscription.value = null
      const panel = await setup()
      expect(panel.isSalesManagedPlan.value).toBe(true)
      expect(panel.isPlanEnded.value).toBe(true)
    })

    // Without a team signal or a real tier there is nothing to hang the
    // ended-team treatment on — a terminal tierless payload off the team
    // plan is most plausibly lapsed personal, which the upgrade banner owns.
    it('keeps a tierless terminal plan off the team plan out of the treatment', async () => {
      mockIsTeamPlan.value = false
      mockSubscriptionStatus.value = 'ended'
      mockSubscription.value = null
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(false)
    })

    it.for([true, false])(
      'renders the server invite permission %s for an ended plan with collapsed seats',
      async (canInvite) => {
        mockIsTeamPlan.value = false
        mockMaxSeats.value = 1
        mockSubscriptionStatus.value = 'ended'
        mockSubscription.value = { tier: 'ENTERPRISE', isCancelled: false }
        useBillingCapabilities().canInviteMembers = computed(() =>
          receiveServerFact('can_invite_members', canInvite),
        )
        const panel = await setup()
        expect(panel.isPlanEnded.value).toBe(true)
        expect(panel.isSalesManagedPlan.value).toBe(true)
        expect(panel.showInviteButton.value).toBe(canInvite)
        expect(panel.showInviteButton.value).toBe(canInvite)
        expect(panel.uiConfig.value.showMembersList).toBe(true)
        panel.handleInviteMember()
        expect(
          useWorkspaceDialogs().showInviteMemberDialog,
        ).toHaveBeenCalledTimes(canInvite ? 1 : 0)
        expect(
          useWorkspaceDialogs().showInviteMemberUpsellDialog,
        ).not.toHaveBeenCalled()
      },
    )

    // A lapsed personal workspace is seatless and outside the ended
    // treatment; an Invite button that can never enable must not appear.
    it('hides the invite button for a lapsed personal workspace', async () => {
      mockIsTeamPlan.value = false
      mockSubscriptionStatus.value = 'ended'
      mockMaxSeats.value = 1
      useBillingCapabilities().canInviteMembers = computed(() =>
        receiveServerFact('can_invite_members', false),
      )
      const panel = await setup()
      expect(panel.isPlanEnded.value).toBe(false)
      expect(panel.showInviteButton.value).toBe(false)
    })

    it('enables invite for a Team-plan owner over personal defaults', async () => {
      mockPermissions.value = {
        ...mockPermissions.value,
        canInviteMembers: false,
      }
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(true)
      expect(panel.showInviteButton.value).toBe(true)
    })

    it('hides the invite button for workspace members', async () => {
      mockWorkspaceRole.value = 'member'
      useBillingCapabilities().canInviteMembers = computed(() =>
        receiveServerFact('can_invite_members', false),
      )
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(false)
    })

    it('keeps management available when a full workspace cannot invite', async () => {
      useBillingCapabilities().canInviteMembers = computed(() =>
        receiveServerFact('can_invite_members', false),
      )
      useBillingCapabilities().canChangeSeats = computed(() => false)
      mockSubscription.value = { tier: 'ENTERPRISE', isCancelled: true }
      mockMaxSeats.value = 73
      mockOccupiedSeats.value = 73
      workspaceMembers = [createMember({ id: 'member-1' })]
      workspacePendingInvites = [createInvite({ id: 'inv-1' })]
      updateWorkspaceStore()
      const panel = await setup()
      const member = createMember({ id: 'member-1' })

      expect(panel.showInviteButton.value).toBe(false)
      expect(panel.showInviteButton.value).toBe(false)
      expect(panel.permissions.value.canViewPendingInvites).toBe(true)
      expect(panel.showViewTabs.value).toBe(true)
      expect(panel.uiConfig.value.showPendingTab).toBe(true)
      expect(panel.memberMenuItems(member)).not.toEqual([])
      await panel.handleResendInvite(createInvite({ id: 'inv-1' }))
      panel.handleRevokeInvite(createInvite({ id: 'inv-1' }))
      panel.handleRemoveMember(member)
      panel.handleChangeRole(member, 'owner')
      panel.handleInviteMember()

      expect(workspaceStore.resendInvite).toHaveBeenCalledWith('inv-1')
      expect(useWorkspaceDialogs().showRevokeInviteDialog).toHaveBeenCalledWith(
        'inv-1',
      )
      expect(useWorkspaceDialogs().showRemoveMemberDialog).toHaveBeenCalledWith(
        'member-1',
      )
      expect(
        useWorkspaceDialogs().showChangeMemberRoleDialog,
      ).toHaveBeenCalled()
      expect(
        useWorkspaceDialogs().showInviteMemberDialog,
      ).not.toHaveBeenCalled()
    })

    it('hides management actions when the server denies member management', async () => {
      useBillingCapabilities().canManageMembers = computed(() =>
        receiveServerFact('can_manage_members', false),
      )
      const panel = await setup()
      const member = createMember({ id: 'member-1' })

      expect(panel.permissions.value.canManageMembers).toBe(false)
      panel.handleRemoveMember(member)
      panel.handleChangeRole(member, 'owner')
      await panel.handleResendInvite(createInvite())
      panel.handleRevokeInvite(createInvite())
      expect(panel.permissions.value.canViewPendingInvites).toBe(false)
      expect(workspaceStore.resendInvite).not.toHaveBeenCalled()
      expect(
        useWorkspaceDialogs().showRevokeInviteDialog,
      ).not.toHaveBeenCalled()

      expect(
        useWorkspaceDialogs().showRemoveMemberDialog,
      ).not.toHaveBeenCalled()
      expect(
        useWorkspaceDialogs().showChangeMemberRoleDialog,
      ).not.toHaveBeenCalled()
    })

    it('honors the resolved invitation capability while billing is initializing', async () => {
      mockIsInitialized.value = false
      const panel = await setup()
      expect(panel.showInviteButton.value).toBe(true)
      panel.handleInviteMember()
      expect(useWorkspaceDialogs().showInviteMemberDialog).toHaveBeenCalled()
      expect(
        useWorkspaceDialogs().showInviteMemberUpsellDialog,
      ).not.toHaveBeenCalled()
    })
  })

  function setCapability(
    name: 'canInviteMembers' | 'canManageMembers' | 'canChangeSeats',
    value: boolean,
  ) {
    const capabilities = useBillingCapabilities()
    if (name === 'canChangeSeats') {
      capabilities.canChangeSeats = computed(() => value)
    } else if (name === 'canInviteMembers') {
      capabilities.canInviteMembers = computed(() =>
        receiveServerFact('can_invite_members', value),
      )
    } else {
      capabilities.canManageMembers = computed(() =>
        receiveServerFact('can_manage_members', value),
      )
    }
  }

  function flipCapability(
    name: 'canInviteMembers' | 'canManageMembers' | 'canChangeSeats',
  ) {
    setCapability(name, !useBillingCapabilities()[name].value)
  }

  function endPlan() {
    mockSubscriptionStatus.value = 'ended'
    mockCanAccessSubscriptionFeatures.value = false
  }

  const planAndRolePerturbations = [
    { name: 'an ended plan', apply: endPlan },
    {
      name: 'an Enterprise tier',
      apply: () => {
        mockSubscription.value = { tier: 'ENTERPRISE', isCancelled: false }
      },
    },
    {
      name: 'an ended Enterprise plan with one seat',
      apply: () => {
        endPlan()
        mockSubscription.value = { tier: 'ENTERPRISE', isCancelled: false }
        mockMaxSeats.value = 1
      },
    },
    {
      name: 'one seat',
      apply: () => {
        mockMaxSeats.value = 1
      },
    },
    {
      name: 'a personal plan',
      apply: () => {
        mockIsTeamPlan.value = false
      },
    },
    {
      name: 'a scheduled cancellation',
      apply: () => {
        mockSubscriptionStatus.value = 'canceled'
        mockSubscription.value = { tier: 'PRO', isCancelled: true }
      },
    },
    {
      name: 'no subscription management',
      apply: () => {
        mockPermissions.value = {
          ...mockPermissions.value,
          canManageSubscription: false,
        }
      },
    },
    {
      name: 'the member role',
      apply: () => {
        mockWorkspaceRole.value = 'member'
      },
    },
    {
      name: 'a flipped can_change_seats',
      apply: () => flipCapability('canChangeSeats'),
    },
  ]

  describeServerFactGate({
    name: 'Invite (can_invite_members)',
    fact: { set: (value) => setCapability('canInviteMembers', value) },
    perturbations: [
      ...planAndRolePerturbations,
      {
        name: 'a flipped can_manage_members',
        apply: () => flipCapability('canManageMembers'),
      },
    ],
    mount: setup,
    read: (panel) => ({
      showInviteButton: panel.showInviteButton.value,
      canInviteMembers: panel.permissions.value.canInviteMembers,
    }),
  })

  describeServerFactGate({
    name: 'Member management (can_manage_members)',
    fact: { set: (value) => setCapability('canManageMembers', value) },
    perturbations: [
      ...planAndRolePerturbations,
      {
        name: 'a flipped can_invite_members',
        apply: () => flipCapability('canInviteMembers'),
      },
    ],
    mount: setup,
    read: (panel) => ({
      canManageMembers: panel.permissions.value.canManageMembers,
      canViewPendingInvites: panel.permissions.value.canViewPendingInvites,
      showPendingTab: panel.uiConfig.value.showPendingTab,
      hasMemberActions: panel.memberMenuItems(createMember()).length > 0,
    }),
  })

  describeServerFactGate({
    name: 'Roster visibility (members response)',
    fact: {
      set: (loaded) => {
        workspaceMembersLoaded = loaded
        workspaceType = 'team'
        mockMembers.value = [createMember(), createMember({ id: 'member-2' })]
      },
    },
    perturbations: [
      ...planAndRolePerturbations,
      {
        name: 'a flipped can_manage_members',
        apply: () => flipCapability('canManageMembers'),
      },
      {
        name: 'a flipped can_invite_members',
        apply: () => flipCapability('canInviteMembers'),
      },
    ],
    mount: setup,
    read: (panel) => ({
      canViewOtherMembers: panel.permissions.value.canViewOtherMembers,
      showMembersList: panel.uiConfig.value.showMembersList,
    }),
  })
})
