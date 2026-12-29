<template>
  <AppDialogPanel
    unpadded
    data-testid="open-shared-workflow-dialog"
    class="w-176 max-w-full"
    :aria-busy="isOpening"
    @close="onCancel"
  >
    <template #title>
      <span data-testid="open-shared-workflow-title">
        {{ $t('openSharedWorkflow.dialogTitle') }}
      </span>
    </template>

    <template v-if="isLoading">
      <main class="flex flex-col gap-8 px-8 pt-4 pb-6 md:flex-row">
        <div role="status" class="flex min-w-0 flex-1 flex-col gap-12 py-4">
          <Skeleton class="h-8 w-3/5" />
          <Skeleton class="h-4 w-4/5" />
        </div>
        <div class="flex w-full flex-col gap-2 py-4 md:w-84 md:shrink-0">
          <Skeleton class="h-4 w-full" />
          <Skeleton class="h-20 w-full rounded-lg" />
        </div>
      </main>
      <footer class="flex items-center justify-end gap-2.5 border-t px-8 py-4">
        <Skeleton class="h-10 w-24" />
        <Skeleton class="h-10 w-40" />
      </footer>
    </template>

    <template v-else-if="error">
      <main class="flex flex-col items-center gap-4 p-8">
        <i
          class="icon-[lucide--circle-alert] size-8 text-warning"
          aria-hidden="true"
        />
        <p class="m-0 text-center text-sm text-muted-foreground">
          {{ $t('openSharedWorkflow.loadError') }}
        </p>
      </main>
      <footer class="flex items-center justify-end gap-2.5 border-t px-8 py-4">
        <Button
          data-testid="open-shared-workflow-error-close"
          variant="secondary"
          size="lg"
          @click="onCancel"
        >
          {{ $t('g.close') }}
        </Button>
      </footer>
    </template>

    <template v-else-if="sharedWorkflow">
      <main
        :class="
          cn(
            'flex min-h-0 flex-col gap-8 overflow-y-auto px-8 pt-4 pb-6',
            hasAssets && 'md:flex-row',
          )
        "
      >
        <div class="flex min-w-0 flex-1 flex-col gap-12 py-4">
          <h2 class="m-0 text-2xl font-semibold wrap-anywhere">
            {{ workflowName }}
          </h2>
          <p
            role="status"
            aria-live="polite"
            class="m-0 flex items-center gap-2 text-sm text-muted-foreground"
          >
            <i
              v-if="isOpening"
              class="icon-[lucide--loader-circle] motion-safe:animate-spin"
              aria-hidden="true"
            />
            <span>
              {{
                isOpening
                  ? $t('openSharedWorkflow.opening')
                  : $t('openSharedWorkflow.copyDescription')
              }}
            </span>
          </p>
        </div>

        <div
          v-if="hasAssets"
          data-testid="open-shared-workflow-assets"
          class="flex w-full flex-col gap-2 py-4 md:w-96 md:shrink-0"
        >
          <CollapsibleRoot
            v-model:open="isWarningExpanded"
            class="overflow-hidden rounded-lg bg-secondary"
          >
            <CollapsibleTrigger as-child>
              <Button
                variant="secondary"
                class="h-auto min-h-8 w-full justify-between px-4 py-1 text-sm whitespace-normal md:whitespace-nowrap"
              >
                <i
                  class="icon-[lucide--circle-alert] text-warning"
                  aria-hidden="true"
                />
                <span class="flex-1 text-left text-sm text-muted-foreground">
                  {{ $t('openSharedWorkflow.nonPublicAssetsWarningLine1') }}
                </span>
                <i
                  :class="
                    cn(
                      'icon-[lucide--chevron-right] text-muted-foreground transition-transform',
                      isWarningExpanded && 'rotate-90',
                    )
                  "
                />
              </Button>
            </CollapsibleTrigger>

            <CollapsibleContent
              class="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down"
            >
              <AssetSectionList :items="nonOwnedAssets" />
            </CollapsibleContent>
          </CollapsibleRoot>
        </div>
      </main>

      <footer
        class="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t px-8 py-4"
      >
        <Button
          data-testid="open-shared-workflow-cancel"
          variant="secondary"
          size="lg"
          :disabled="isOpening"
          @click="onCancel"
        >
          {{ $t('g.cancel') }}
        </Button>
        <Button
          v-if="hasAssets"
          data-testid="open-shared-workflow-open-without-importing"
          variant="secondary"
          size="lg"
          :loading="openingAction === 'open-only'"
          :disabled="isOpening"
          @click="onOpenWithoutImporting(sharedWorkflow)"
        >
          {{ $t('openSharedWorkflow.openWithoutImporting') }}
        </Button>
        <Button
          data-testid="open-shared-workflow-confirm"
          variant="primary"
          size="lg"
          :loading="openingAction === 'copy-and-open'"
          :disabled="isOpening"
          @click="onConfirm(sharedWorkflow)"
        >
          {{
            hasAssets
              ? $t('openSharedWorkflow.copyAssetsAndOpen')
              : $t('openSharedWorkflow.openWorkflow')
          }}
        </Button>
      </footer>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { cn } from '@comfyorg/tailwind-utils'
import { useAsyncState } from '@vueuse/core'
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from 'reka-ui'
import { computed, ref } from 'vue'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import AssetSectionList from '@/platform/workflow/sharing/components/AssetSectionList.vue'
import { reportSharedWorkflowLoadFailure } from '@/platform/workflow/sharing/services/sharedWorkflowLoadError'
import { useWorkflowShareService } from '@/platform/workflow/sharing/services/workflowShareService'
import type { SharedWorkflowPayload } from '@/platform/workflow/sharing/types/shareTypes'

type OpeningAction = 'copy-and-open' | 'open-only'

const {
  shareId,
  openingAction = null,
  onConfirm,
  onOpenWithoutImporting,
  onCancel,
} = defineProps<{
  shareId: string
  openingAction?: OpeningAction | null
  onConfirm: (payload: SharedWorkflowPayload) => void
  onOpenWithoutImporting: (payload: SharedWorkflowPayload) => void
  onCancel: () => void
}>()

const workflowShareService = useWorkflowShareService()
const isWarningExpanded = ref(true)

const {
  state: sharedWorkflow,
  isLoading,
  error,
} = useAsyncState(() => workflowShareService.getSharedWorkflow(shareId), null, {
  onError: (loadError) =>
    reportSharedWorkflowLoadFailure(
      loadError,
      'error_loading_shared_workflow',
      shareId,
    ),
})

const nonOwnedAssets = computed(
  () => sharedWorkflow.value?.assets.filter((a) => !a.in_library) ?? [],
)

const hasAssets = computed(() => nonOwnedAssets.value.length > 0)
const isOpening = computed(() => openingAction !== null)

const workflowName = computed(() => {
  if (!sharedWorkflow.value) return ''
  if (sharedWorkflow.value.name) return sharedWorkflow.value.name
  const jsonName = (
    sharedWorkflow.value.workflowJson as Record<string, unknown>
  ).name
  if (typeof jsonName === 'string' && jsonName) return jsonName
  return ''
})
</script>
