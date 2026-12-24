<template>
  <div
    :class="
      cn(
        'workflow-tabs-container flex h-full flex-auto flex-row gap-1 overflow-hidden bg-background px-1',
        isDesktop ? 'max-w-[env(titlebar-area-width,100vw)]' : 'max-w-full',
      )
    "
  >
    <div
      ref="tabStripRef"
      data-testid="workflow-tab-strip"
      class="no-drag scrollbar-thin scrollbar-thumb-smoke-500/50 scrollbar-track-transparent overflow-x-auto overflow-y-hidden"
      @wheel="handleWheel"
      @transitionend="handleTabResize"
    >
      <Tabs
        class="h-full"
        :model-value="workflowStore.activeWorkflow?.path ?? ''"
        activation-mode="manual"
        @update:model-value="openWorkflowByPath"
      >
        <TabsList
          as-child
          :class="
            cn(
              'workflow-tabs h-full flex-nowrap gap-1',
              isOverflowing &&
                'after:-ml-1 after:h-px after:w-px after:shrink-0 after:content-[\'\']',
              props.class,
            )
          "
        >
          <div
            data-testid="workflow-tabs-list"
            :role="undefined"
            :aria-orientation="undefined"
          >
            <WorkflowTab
              v-for="(option, index) in options"
              :key="option.value"
              :workflow-option="option"
              :trigger-id="tabTriggerId(index)"
              :is-first="index === 0"
              :is-last="index === options.length - 1"
              :compact="isOverflowing"
              @click.middle="onCloseWorkflow(option)"
              @close-to-left="closeWorkflows(options.slice(0, index))"
              @close-to-right="closeWorkflows(options.slice(index + 1))"
              @close-others="
                closeWorkflows([
                  ...options.slice(index + 1),
                  ...options.slice(0, index),
                ])
              "
            />
          </div>
        </TabsList>
      </Tabs>
    </div>
    <div
      v-if="tabTriggerIds"
      role="tablist"
      :aria-label="$t('g.openWorkflows')"
      aria-orientation="horizontal"
      :aria-owns="tabTriggerIds"
      class="sr-only"
    />
    <WorkflowOverflowMenu
      v-if="isOverflowing"
      :workflows="workflowStore.openWorkflows"
      :active-workflow="workflowStore.activeWorkflow"
    />
    <Button
      v-if="can('project.workflow', 'write_own')"
      :tooltip="$t('sideToolbar.newBlankWorkflow')"
      class="new-blank-workflow-button no-drag shrink-0 self-center"
      variant="muted-textonly"
      size="icon"
      :aria-label="$t('sideToolbar.newBlankWorkflow')"
      @click="() => commandStore.execute('Comfy.NewBlankWorkflow')"
    >
      <i class="icon-[lucide--plus] size-6" />
    </Button>
    <TopbarActions />
    <div
      v-if="isDesktop"
      class="window-actions-spacer app-drag min-w-[min(75px,env(titlebar-area-width,0)*9999)] flex-auto shrink-0"
    />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Tabs from '@comfyorg/design-system/tabs/Tabs'
import TabsList from '@comfyorg/design-system/tabs/TabsList'
import { cn } from '@comfyorg/tailwind-utils'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, ref, useId, watch } from 'vue'

import TopbarActions from '@/components/TopbarActions.vue'
import { useOverflowObserver } from '@/composables/element/useOverflowObserver'
import { useWorkflowStatusDismissal } from '@/composables/useWorkflowStatusDismissal'
import { isDesktop } from '@/platform/distribution/types'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import WorkflowTab from '@/platform/workflow/management/components/tabs/WorkflowTab.vue'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useWorkspaceStore } from '@/stores/workspaceStore'

import WorkflowOverflowMenu from './WorkflowOverflowMenu.vue'

interface WorkflowOption {
  value: string
  workflow: ComfyWorkflow
}

const props = defineProps<{
  class?: string
}>()

const workspaceStore = useWorkspaceStore()
const workflowStore = useWorkflowStore()
const workflowService = useWorkflowService()
const commandStore = useCommandStore()
const { can } = useProjectPermissions()

useWorkflowStatusDismissal()

const tabStripRef = ref<HTMLElement | null>(null)
const tabIdBase = useId()
const tabTriggerId = (index: number) =>
  `workflow-tab-trigger-${tabIdBase}-${index}`

const options = computed<WorkflowOption[]>(() =>
  workflowStore.openWorkflows.map((workflow) => ({
    value: workflow.path,
    workflow,
  })),
)

const tabTriggerIds = computed(() =>
  options.value.map((_, index) => tabTriggerId(index)).join(' '),
)

async function openWorkflowByPath(path: string | number) {
  const option = options.value.find(({ value }) => value === path)
  if (!option) return
  await workflowService.openWorkflow(option.workflow, { initiator: 'user' })
}

const closeWorkflows = (options: WorkflowOption[]) =>
  workflowService.closeWorkflows(
    options.map(({ workflow }) => workflow),
    { warnIfUnsaved: !workspaceStore.shiftDown, initiator: 'user' },
  )

const onCloseWorkflow = async (option: WorkflowOption) => {
  await closeWorkflows([option])
}

const WHEEL_LINE_HEIGHT_PX = 16

function handleWheel(event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) return
  if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
  event.preventDefault()
  const unit =
    event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? WHEEL_LINE_HEIGHT_PX
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? (tabStripRef.value?.clientWidth ?? 0)
        : 1
  tabStripRef.value?.scrollBy({ left: event.deltaY * unit })
}

async function revealActiveTab() {
  await nextTick()
  const strip = tabStripRef.value
  const activeTab = strip?.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  )
  if (!strip || !activeTab) return
  activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const stripRect = strip.getBoundingClientRect()
  const tabRect = activeTab.getBoundingClientRect()
  if (tabRect.left < stripRect.left) {
    strip.scrollLeft -= Math.ceil(stripRect.left - tabRect.left)
  } else if (tabRect.right > stripRect.right) {
    strip.scrollLeft += Math.ceil(tabRect.right - stripRect.right)
  }
}

const { isOverflowing, checkOverflow } = useOverflowObserver(tabStripRef, {
  useResizeObserver: false,
})

useResizeObserver(tabStripRef, () => {
  checkOverflow()
  void revealActiveTab()
})

watch(
  () => workflowStore.activeWorkflow,
  async () => {
    await revealActiveTab()
    checkOverflow()
  },
  { immediate: true },
)

function handleTabResize(event: TransitionEvent) {
  if (event.propertyName !== 'flex-shrink') return
  checkOverflow()
  void revealActiveTab()
}
</script>
