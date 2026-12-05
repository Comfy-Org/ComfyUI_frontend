<template>
  <div
    :data-testid="`member-row-${member.id}`"
    :class="
      cn(
        'grid w-full items-center border-b border-border/30 p-2 last:border-0',
        isSingleSeatPlan ? 'grid-cols-1' : gridCols
      )
    "
  >
    <div class="flex items-center gap-3">
      <UserAvatar
        v-if="isCurrentUser && photoUrl"
        :label="$t('auth.login.userAvatar')"
        :photo-url="photoUrl"
        icon-class="size-5"
      />
      <div
        v-else
        class="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary"
      >
        <span class="text-sm text-muted-foreground">
          {{ memberInitial }}
        </span>
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <span class="text-foreground">
          {{ member.name }}
          <span v-if="isCurrentUser" class="text-muted-foreground">
            ({{ $t('g.you') }})
          </span>
        </span>
        <span class="text-muted-foreground">
          {{ member.email }}
        </span>
      </div>
    </div>
    <span
      v-if="showRoleColumn && !isSingleSeatPlan"
      :class="
        cn('text-sm text-muted-foreground', !showCreditsColumn && 'text-right')
      "
    >
      {{ roleLabel }}
    </span>
    <div v-if="showCreditsColumn" class="text-sm tabular-nums">
      <div v-if="hasCreditLimit" class="flex flex-col gap-1">
        <span class="text-foreground">{{ creditsLabel }}</span>
        <div
          v-if="hasCreditUsage"
          class="h-1 overflow-hidden rounded-full bg-accent"
          role="progressbar"
          :aria-valuenow="creditUsagePercent"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-label="$t('workspacePanel.members.columns.creditsUsed')"
          :aria-valuetext="creditUsageValueText"
        >
          <div
            class="h-full rounded-full bg-credit"
            :style="{ width: `${creditUsagePercent}%` }"
          />
        </div>
      </div>
      <span v-else class="text-muted-foreground">{{ creditsLabel }}</span>
    </div>
    <div
      v-if="canManageMembers && !isSingleSeatPlan"
      class="flex items-center justify-end"
    >
      <Menu v-if="menuItems.length > 0" :items="menuItems">
        <template #trigger>
          <Button
            :tooltip="$t('g.moreOptions')"
            variant="muted-textonly"
            size="icon"
            :aria-label="$t('g.moreOptions')"
            icon="icon-[lucide--ellipsis]"
          />
        </template>
      </Menu>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Menu from '@comfyorg/design-system/menu/Menu'
import UserAvatar from '@comfyorg/design-system/common/UserAvatar'
import Button from '@comfyorg/design-system/button/Button'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { WorkspaceMember } from '@/platform/workspace/stores/teamWorkspaceStore'
import { cn } from '@comfyorg/tailwind-utils'

const {
  member,
  showRoleColumn = false,
  showCreditsColumn = false,
  canManageMembers = false,
  isSingleSeatPlan = false,
  menuItems = []
} = defineProps<{
  member: WorkspaceMember
  isCurrentUser: boolean
  photoUrl?: string
  gridCols: string
  showRoleColumn?: boolean
  showCreditsColumn?: boolean
  canManageMembers?: boolean
  isSingleSeatPlan?: boolean
  menuItems?: MenuItem[]
}>()

const { n, t } = useI18n()
const { flags } = useFeatureFlags()
const roleLabel = computed(() => {
  if (member.role === 'owner') return t('workspaceSwitcher.roleOwner')
  if (flags.projectsEnabled && member.workspaceAdmin)
    return t('workspaceSwitcher.roleWorkspaceAdmin')
  return t('workspaceSwitcher.roleMember')
})
const hasCreditLimit = computed(
  () =>
    member.monthlyCreditLimit !== null &&
    member.monthlyCreditLimit !== undefined
)
const hasCreditUsage = computed(() => member.creditsUsedThisMonth !== undefined)
const creditsLabel = computed(() => {
  const used = member.creditsUsedThisMonth
  const limit = member.monthlyCreditLimit
  if (used === undefined) return limit == null ? '—' : `— / ${n(limit)}`
  return limit == null ? n(used) : `${n(used)} / ${n(limit)}`
})

const creditUsagePercent = computed(() => {
  const used = member.creditsUsedThisMonth
  const limit = member.monthlyCreditLimit
  if (used === undefined || limit == null) return 0
  if (limit === 0) return 100
  return Math.min(100, (used / limit) * 100)
})

const creditUsageValueText = computed(() =>
  t('subscription.monthlyUsageProgress', {
    used: n(member.creditsUsedThisMonth ?? 0),
    total: n(member.monthlyCreditLimit ?? 0)
  })
)

const memberInitial = computed(() =>
  (member.name?.trim() || member.email).charAt(0).toUpperCase()
)
</script>
