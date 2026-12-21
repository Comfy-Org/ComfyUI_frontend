import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAccountUI } from '@/platform/account/composables/useAccountUI'
import { useWorkspaceDialogs } from '@/platform/account/composables/useWorkspaceDialogs'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { usePlanEnded } from '@/platform/billing/composables/usePlanEnded'
import { useTeamPlan } from '@/platform/billing/composables/useTeamPlan'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import type { ServerFact } from '@/platform/serverFacts/serverFact'
import { narrowServerFact } from '@/platform/serverFacts/serverFact'
import type { WorkspaceRole } from '@/platform/workspace/api/workspaceApi'
import type {
  WorkspacePendingInvite,
  WorkspaceMember,
} from '@/platform/workspace/stores/teamWorkspaceStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

type ActiveView = 'active' | 'pending'
type SortField = 'inviteDate' | 'expiryDate'
type SortDirection = 'asc' | 'desc'

interface MemberGates {
  canViewPendingInvites: ServerFact<'can_manage_members'>
  canInviteMembers: ServerFact<'can_invite_members'>
  canManageInvites: ServerFact<'can_manage_members'>
  canManageMembers: ServerFact<'can_manage_members'>
}

type MembersPanelPermissions = Omit<
  ReturnType<typeof useAccountUI>['permissions']['value'],
  keyof MemberGates
> &
  MemberGates

export function sortMembers(
  members: WorkspaceMember[],
  currentUserEmail: string | null,
  originalOwnerId: string | null = null,
): WorkspaceMember[] {
  return [...members].sort((a, b) => {
    const aIsOriginalOwner = a.id === originalOwnerId
    const bIsOriginalOwner = b.id === originalOwnerId
    if (aIsOriginalOwner && !bIsOriginalOwner) return -1
    if (!aIsOriginalOwner && bIsOriginalOwner) return 1

    if (a.role !== b.role) return a.role === 'owner' ? -1 : 1

    const aIsCurrent = a.email.toLowerCase() === currentUserEmail?.toLowerCase()
    const bIsCurrent = b.email.toLowerCase() === currentUserEmail?.toLowerCase()
    if (aIsCurrent && !bIsCurrent) return -1
    if (!aIsCurrent && bIsCurrent) return 1

    return b.joinDate.getTime() - a.joinDate.getTime()
  })
}

export function filterBySearch<T extends { email: string; name?: string }>(
  items: T[],
  query: string,
): T[] {
  if (!query) return items
  const q = query.toLowerCase()
  return items.filter(
    (item) =>
      item.email.toLowerCase().includes(q) ||
      ('name' in item && item.name?.toLowerCase().includes(q)),
  )
}

export function sortPendingInvites(
  invites: WorkspacePendingInvite[],
  sortField: SortField,
  sortDirection: SortDirection,
): WorkspacePendingInvite[] {
  return [...invites].sort((a, b) => {
    const aDate = getInviteDate(a, sortField)
    const bDate = getInviteDate(b, sortField)
    if (!aDate || !bDate) return 0
    const aValue = aDate.getTime()
    const bValue = bDate.getTime()
    return sortDirection === 'asc' ? aValue - bValue : bValue - aValue
  })
}

function getInviteDate(
  invite: WorkspacePendingInvite,
  field: SortField,
): Date | undefined {
  return invite[field]
}

export function useMembersPanel() {
  const { t } = useI18n()
  const toast = useToast()
  const { userPhotoUrl, userEmail, userDisplayName } = useCurrentUser()
  const { flags } = useFeatureFlags()
  const {
    showRemoveMemberDialog,
    showRevokeInviteDialog,
    showChangeMemberRoleDialog,
    showWorkspaceAdminDialog,
    showSetMemberCreditLimitDialog,
    showInviteMemberDialog,
  } = useWorkspaceDialogs()
  const workspaceStore = useTeamWorkspaceStore()
  const {
    activeWorkspace,
    isInPersonalWorkspace,
    members,
    membersLoaded,
    pendingInvites,
    pendingInvitesLoaded,
    originalOwnerId,
  } = storeToRefs(workspaceStore)
  const totalMembers = computed(
    () => activeWorkspace.value?.totalMembers ?? members.value.length,
  )
  const { resendInvite } = workspaceStore
  const {
    permissions: workspacePermissions,
    uiConfig: workspaceUiConfig,
    isWorkspaceMenuInHeader,
  } = useAccountUI()
  const { hasTeamPlan, isOnTeamPlan, hasMemberSeats, isPlanLoading } =
    useTeamPlan()
  const subscriptionDialog = useSubscriptionDialog()
  const { maxSeats } = useBillingContext()
  const { canManageMembers, canInviteMembers } = useBillingCapabilities()

  const { isPlanEnded, isSalesManagedPlan } = usePlanEnded()

  const permissions = computed((): MembersPanelPermissions => {
    const canManage = canManageMembers.value

    return {
      ...workspacePermissions.value,
      canViewOtherMembers: membersLoaded.value,
      canViewPendingInvites: canManage,
      canInviteMembers: canInviteMembers.value,
      canManageInvites: canManage,
      canManageMembers: canManage,
    }
  })

  const hasMultipleMembers = computed(() => members.value.length > 1)

  const showMinimalMemberLayout = computed(
    () =>
      !membersLoaded.value ||
      (isInPersonalWorkspace.value && members.value.length === 1),
  )

  const uiConfig = computed(() => {
    if (showMinimalMemberLayout.value) {
      return {
        ...workspaceUiConfig.value,
        showMembersList: false,
        showPendingTab: permissions.value.canViewPendingInvites,
        showSearch: false,
        showRoleColumn: false,
        showCreditsColumn: false,
        membersGridCols: 'grid-cols-1',
        pendingGridCols: 'grid-cols-[50%_20%_20%_10%]',
        headerGridCols: 'grid-cols-1',
      }
    }

    if (canManageMembers.value) {
      return {
        ...workspaceUiConfig.value,
        showMembersList: true,
        showPendingTab: true,
        showSearch: true,
        showRoleColumn: true,
        membersGridCols: workspaceUiConfig.value.showCreditsColumn
          ? workspaceUiConfig.value.membersGridCols
          : 'grid-cols-[50%_40%_10%]',
        pendingGridCols: 'grid-cols-[50%_20%_20%_10%]',
        headerGridCols: workspaceUiConfig.value.showCreditsColumn
          ? workspaceUiConfig.value.headerGridCols
          : 'grid-cols-[50%_40%_10%]',
      }
    }

    return {
      ...workspaceUiConfig.value,
      showMembersList: true,
      showPendingTab: false,
      showSearch: true,
      showRoleColumn: true,
      membersGridCols: 'grid-cols-[1fr_auto]',
      pendingGridCols: 'grid-cols-[50%_20%_20%_10%]',
      headerGridCols: 'grid-cols-[1fr_auto]',
    }
  })

  const showSearch = computed(
    () => uiConfig.value.showSearch && hasMultipleMembers.value,
  )

  const hasTabContent = computed(
    () => hasMultipleMembers.value || pendingInvites.value.length > 0,
  )

  const showViewTabs = computed(() =>
    narrowServerFact(
      permissions.value.canViewPendingInvites,
      hasTabContent.value,
    ),
  )

  const showInviteButton = computed(() => canInviteMembers.value)
  const showWorkspaceMenu = computed(() => !isWorkspaceMenuInHeader.value)

  function handleInviteMember() {
    if (canInviteMembers.value) void showInviteMemberDialog()
  }

  const personalWorkspaceMember = computed<WorkspaceMember>(() => ({
    id: 'self',
    name: userDisplayName.value ?? '',
    email: userEmail.value ?? '',
    role: 'owner' as const,
    joinDate: new Date(0),
    isOriginalOwner: true,
  }))

  const searchQuery = ref('')
  const activeView = ref<ActiveView>('active')
  const sortField = ref<SortField>('inviteDate')
  const sortDirection = ref<SortDirection>('desc')

  function memberMenuItems(member: WorkspaceMember): MenuItem[] {
    if (!permissions.value.canManageMembers) return []

    const creditLimitItem: MenuItem = {
      label: t('workspacePanel.members.actions.setCreditLimit'),
      command: () =>
        void showSetMemberCreditLimitDialog({
          memberId: member.id,
          memberName: member.name,
          creditsUsed: member.creditsUsedThisMonth,
          currentLimit: member.monthlyCreditLimit,
        }),
    }

    if (isCurrentUser(member) || isOriginalOwner(member)) {
      return []
    }

    return [
      ...(member.canChangeRole
        ? [
            {
              label: t('workspacePanel.members.actions.changeRole'),
              radioGroup: {
                value: member.role,
                options: [
                  {
                    value: 'owner',
                    label: t('workspaceSwitcher.roleOwner'),
                    command: () => handleChangeRole(member, 'owner'),
                  },
                  {
                    value: 'member',
                    label: t('workspaceSwitcher.roleMember'),
                    command: () => handleChangeRole(member, 'member'),
                  },
                ],
              },
            },
          ]
        : []),
      ...(canSetWorkspaceAdmin(member)
        ? [
            {
              label: member.workspaceAdmin
                ? t('workspacePanel.members.actions.removeWorkspaceAdmin')
                : t('workspacePanel.members.actions.makeWorkspaceAdmin'),
              command: () => handleSetWorkspaceAdmin(member),
            },
          ]
        : []),
      ...(flags.memberCreditLimitsEnabled && member.role === 'member'
        ? [creditLimitItem]
        : []),
      ...(member.canRemove
        ? [
            {
              label: t('workspacePanel.members.actions.removeMember'),
              command: () => handleRemoveMember(member),
            },
          ]
        : []),
    ]
  }

  function canSetWorkspaceAdmin(member: WorkspaceMember): boolean {
    return member.canGrantWorkspaceAdmin === true
  }

  function isCurrentUser(member: WorkspaceMember): boolean {
    return member.email.toLowerCase() === userEmail.value?.toLowerCase()
  }

  function isOriginalOwner(member: WorkspaceMember): boolean {
    return (
      activeWorkspace.value?.type === 'personal' &&
      member.id === originalOwnerId.value
    )
  }

  const filteredMembers = computed(() => {
    const searched = filterBySearch(members.value, searchQuery.value)
    return sortMembers(searched, userEmail.value ?? null, originalOwnerId.value)
  })

  // Built once per member list rather than per row on every render, so an
  // unrelated re-render (e.g. typing in the search box) doesn't rebuild every
  // row's menu and churn MemberListItem's props.
  const memberMenus = computed(
    () => new Map(filteredMembers.value.map((m) => [m.id, memberMenuItems(m)])),
  )

  const filteredPendingInvites = computed(() => {
    const searched = filterBySearch(pendingInvites.value, searchQuery.value)
    return sortPendingInvites(searched, sortField.value, sortDirection.value)
  })

  function toggleSort(field: SortField) {
    if (sortField.value === field) {
      sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
    } else {
      sortField.value = field
      sortDirection.value = 'desc'
    }
  }

  async function handleResendInvite(invite: WorkspacePendingInvite) {
    if (!permissions.value.canManageInvites) return
    try {
      await resendInvite(invite.id)
      toast.success(t('workspacePanel.toast.inviteResent'), { duration: 2000 })
    } catch {
      toast.error(t('workspacePanel.toast.inviteResendFailed'))
    }
  }

  function handleRevokeInvite(invite: WorkspacePendingInvite) {
    if (!permissions.value.canManageInvites) return
    void showRevokeInviteDialog(invite.id)
  }

  function handleRemoveMember(member: WorkspaceMember) {
    if (!permissions.value.canManageMembers) return
    void showRemoveMemberDialog(member.id)
  }

  function handleChangeRole(
    member: WorkspaceMember,
    targetRole: WorkspaceRole,
  ) {
    if (!permissions.value.canManageMembers) return
    if (member.role === targetRole) return
    void showChangeMemberRoleDialog({
      memberId: member.id,
      memberName: member.name.trim() || member.email,
      targetRole,
    })
  }

  function handleSetWorkspaceAdmin(member: WorkspaceMember) {
    if (!canSetWorkspaceAdmin(member)) return
    void showWorkspaceAdminDialog({
      memberId: member.id,
      memberName: member.name,
      grant: !member.workspaceAdmin,
    })
  }

  function showTeamPlans() {
    void subscriptionDialog.show({
      planMode: 'team',
      reason: 'team_members_panel',
    })
  }

  return {
    searchQuery,
    activeView,
    sortField,
    sortDirection,
    maxSeats,
    isInPersonalWorkspace,
    hasTeamPlan,
    isOnTeamPlan,
    isPlanEnded,
    isSalesManagedPlan,
    hasMemberSeats,
    isPlanLoading,
    hasMultipleMembers,
    showSearch,
    showViewTabs,
    showInviteButton,
    showWorkspaceMenu,
    handleInviteMember,
    personalWorkspaceMember,
    filteredMembers,
    filteredPendingInvites,
    memberMenuItems,
    memberMenus,
    members,
    membersLoaded,
    totalMembers,
    pendingInvites,
    pendingInvitesLoaded,
    permissions,
    uiConfig,
    userPhotoUrl,
    isCurrentUser,
    isOriginalOwner,
    toggleSort,
    showTeamPlans,
    handleResendInvite,
    handleRevokeInvite,
    handleRemoveMember,
    handleChangeRole,
    handleSetWorkspaceAdmin,
  }
}
