<template>
  <section class="flex flex-col gap-2">
    <p
      v-if="notice"
      class="m-0 rounded-lg bg-ink-400 p-3 text-sm text-foreground"
      data-testid="every-workspace-notice"
    >
      {{ notice }}
    </p>
    <template v-else>
      <p class="m-0 text-sm font-medium">
        {{ label }}
      </p>
      <div
        v-if="workspaces.length === 0"
        class="rounded-lg bg-ink-400 p-3 text-sm text-muted-foreground"
      >
        {{ t('oauth.consent.noWorkspaces') }}
      </div>
      <RadioGroupRoot
        v-else
        v-model="selectedWorkspaceId"
        :aria-label="label"
        class="m-0 flex scrollbar-custom max-h-72 list-none flex-col divide-y divide-white/10 overflow-hidden overflow-y-auto rounded-lg bg-ink-400 p-0"
      >
        <RadioGroupItem
          v-for="workspace in workspaces"
          :key="workspace.id"
          :value="workspace.id"
          :class="
            cn(
              'flex w-full cursor-pointer items-center gap-3 border-none bg-transparent p-3 text-left transition-colors',
              'hover:bg-ink-300',
              'focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
              selectedWorkspaceId === workspace.id && 'bg-ink-200'
            )
          "
        >
          <WorkspaceProfilePic
            class="size-8 shrink-0 text-sm"
            :workspace-name="workspace.name"
          />
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-sm text-foreground">
              {{ workspace.name }}
            </span>
            <span class="text-xs text-muted-foreground">
              {{ workspaceSecondaryLabel(workspace) }}
            </span>
          </div>
          <i
            v-if="selectedWorkspaceId === workspace.id"
            class="icon-[lucide--check] text-foreground"
            aria-hidden="true"
          />
        </RadioGroupItem>
      </RadioGroupRoot>
    </template>
  </section>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import type { OAuthWorkspace } from '@/platform/cloud/oauth/oauthApi'
import WorkspaceProfilePic from '@/platform/workspace/components/WorkspaceProfilePic.vue'

const { workspaces, label, notice } = defineProps<{
  workspaces: OAuthWorkspace[]
  label: string
  notice?: string
}>()

const selectedWorkspaceId = defineModel<string | undefined>()

const { t } = useI18n()

// Row's secondary label: personal workspaces show "Personal" (role is
// always implicit owner); team workspaces show the role ("Owner"/"Member").
function workspaceSecondaryLabel(workspace: OAuthWorkspace): string {
  if (workspace.type === 'personal') return t('oauth.workspace.personal')
  return workspace.role === 'owner'
    ? t('oauth.workspace.owner')
    : t('oauth.workspace.member')
}
</script>
