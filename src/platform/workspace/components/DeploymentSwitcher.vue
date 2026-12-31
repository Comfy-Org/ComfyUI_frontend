<template>
  <div
    v-if="isOffered && isVisible"
    ref="switcher"
    class="flex shrink-0 items-center"
    data-testid="deployment-switcher"
  >
    <Menu
      :key="menuMounts"
      v-model:open="isOpen"
      :modal="false"
      :side-offset="8"
      :class="cn(switcherMenuWidthClass, switcherMenuMotionClass)"
      @keydown.tab.prevent="closeToTrigger"
    >
      <template #trigger>
        <Button
          variant="secondary"
          size="unset"
          :disabled="isSwitching"
          :tooltip="triggerTooltip"
          tooltip-side="bottom"
          :aria-label="triggerLabel"
          class="group h-8 gap-1 rounded-lg pr-1.5 pl-2 data-[state=open]:bg-accent"
          data-testid="deployment-switcher-trigger"
        >
          <span class="relative flex">
            <DeploymentStatusIcon
              :tone="currentTone"
              :warning="hasNoPick"
              icon-class="size-4"
              ring-class="ring-2 ring-secondary group-hover:ring-accent group-data-[state=open]:ring-accent"
            />
            <span
              v-if="isNew"
              class="absolute -top-0.75 -right-0.75 size-2 rounded-full bg-foreground ring-2 ring-secondary group-hover:ring-accent group-data-[state=open]:ring-accent"
              aria-hidden="true"
              data-testid="deployment-switcher-new"
            />
          </span>
          <span
            v-if="triggerName"
            class="ml-1 max-w-24 truncate text-sm max-sm:hidden"
            data-testid="deployment-switcher-name"
            >{{ triggerName }}</span
          >
          <span
            v-if="triggerBuild"
            class="max-w-24 truncate text-xs text-muted-foreground max-sm:hidden"
            data-testid="deployment-switcher-build-name"
            >{{ triggerBuild }}</span
          >
          <i
            v-if="buildStatus"
            class="icon-[lucide--loader-circle] size-3 animate-spin text-muted-foreground"
            aria-hidden="true"
            data-testid="deployment-switcher-building"
          />
          <i
            class="icon-[lucide--chevron-down] size-3 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-180"
            aria-hidden="true"
          />
          <template v-if="buildStatus" #tooltip>
            {{ buildStatus.stage
            }}<span
              v-if="buildStatus.step"
              class="opacity-50"
              data-testid="deployment-switcher-build-step"
              >{{ ` ${buildStatus.step}` }}</span
            >
          </template>
        </Button>
      </template>
      <DeploymentSwitcherList
        :switching-to
        :on-team-plan
        :can-set-budgets
        @choose="choose"
        @follow="follow"
        @set-default="changeDefault"
        @reload="reload"
        @create-custom-deployment="createCustomDeployment"
        @update-deployment="updateDeployment"
      />
    </Menu>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import { cn } from '@comfyorg/tailwind-utils'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  DEPLOYMENT_LISTING_FOCUS_RETRY_MS,
  DEPLOYMENT_START_POLL_MS,
} from '@/platform/workspace/api/deploymentListingTimeouts'
import DeploymentStatusIcon from '@/platform/workspace/components/DeploymentStatusIcon.vue'
import DeploymentSwitcherList from '@/platform/workspace/components/DeploymentSwitcherList.vue'
import {
  switcherMenuMotionClass,
  switcherMenuWidthClass,
} from '@/platform/workspace/components/deploymentSwitcherStyles'
import {
  COMFY_CLOUD_ROW,
  useDeploymentLabels,
} from '@/platform/workspace/composables/useDeploymentLabels'
import { useDeploymentRows } from '@/platform/workspace/composables/useDeploymentRows'
import { useDeploymentSwitcherOffered } from '@/platform/workspace/composables/useDeploymentSwitcherOffered'
import { useDeploymentSwitchGuard } from '@/platform/workspace/composables/useDeploymentSwitchGuard'
import { useDeploymentVersionWatch } from '@/platform/workspace/composables/useDeploymentVersionWatch'
import {
  confirmUnsavedWorkBeforeSwitch,
  unsavedWorkflows,
} from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import type { UnsavedWorkPrompt } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { openCreateCustomDeploymentDialog } from '@/platform/workspace/openCustomDeploymentDialog'
import { trackDeploymentSwitchClicked } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { buildingName } from '@/platform/workspace/platformFrame/platformFrameBuild'
import type { BuildStage } from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { NEW_DEPLOYMENT_FOR_WORKFLOW } from '@/platform/workspace/platformFrame/platformFrameWaysIn'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackRunTargetRepicked } from '@/platform/workspace/projects/projectsTelemetry'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import type { DeploymentSwitchOutcome } from '@/platform/workspace/stores/deploymentPickStore'
import {
  DEPLOYMENT_SWITCH_CANCELED,
  useDeploymentPickStore,
} from '@/platform/workspace/stores/deploymentPickStore'
import { useApp } from '@/scripts/appInstance'

const { onTeamPlan = false, canSetBudgets = false } = defineProps<{
  onTeamPlan?: boolean
  canSetBudgets?: boolean
}>()

const { t } = useI18n()
const store = useDeploymentPickStore()
const projectsStore = useProjectsStore()
const {
  pickedDeployment,
  pickedDeploymentId,
  goneDeployment,
  isDefaultProject,
  noPickReason,
  isNonDefaultProject,
  isVisible,
  isSwitching,
  listingRefused,
  switcherOpenAsks,
} = storeToRefs(store)
const settingStore = useSettingStore()
const isOffered = useDeploymentSwitcherOffered()
const { currentLabel } = useDeploymentLabels()
const { targetLabel, withoutLeavePrompt, reloadOntoCurrent } =
  useDeploymentSwitchGuard()
const { pickedRow, isAnyStarting } = useDeploymentRows()
const { flags } = useFeatureFlags()
const isWatchingVersion = useDeploymentVersionWatch({
  active: () =>
    isOffered.value && isVisible.value && flags.customDeploymentsEditorEnabled,
  reload,
})
const { can } = useProjectPermissions()
const frames = usePlatformFrameStore()
const { build } = storeToRefs(frames)

const isOpen = ref(false)
const switchingTo = ref<string | null>(null)

const menuMounts = ref(0)

function openOnFreshMenu() {
  if (!isOpen.value) menuMounts.value++
  isOpen.value = true
}

watch(switcherOpenAsks, () => {
  if (!isOffered.value || !isVisible.value) return
  openOnFreshMenu()
})

let pendingRetry: Promise<void> | undefined
let lastFocusRetryAt = -Infinity

onMounted(() => {
  store.switcherMounts++
})
onUnmounted(() => {
  store.switcherMounts--
})

onMounted(() => {
  if (!isOffered.value) return
  pendingRetry = store.loadOnce().finally(() => {
    pendingRetry = undefined
  })
})

useEventListener(window, 'focus', () => {
  if (pendingRetry || !isOffered.value) return
  if (listingRefused.value || isWatchingVersion.value) return
  if (Date.now() - lastFocusRetryAt < DEPLOYMENT_LISTING_FOCUS_RETRY_MS) return
  lastFocusRetryAt = Date.now()
  pendingRetry = store.load().finally(() => {
    pendingRetry = undefined
  })
})

const markedUntilClose = ref(false)
const isNew = computed(
  () =>
    markedUntilClose.value ||
    !settingStore.get('Comfy.DeploymentSwitcher.Seen'),
)

function rememberSeen() {
  markedUntilClose.value = true
  settingStore
    .set('Comfy.DeploymentSwitcher.Seen', true)
    .catch((error: unknown) =>
      reportError(error, {
        errorType: 'error_saving_deployment_switcher_seen',
        surface: 'platform',
      }),
    )
}

watch(isOpen, (open) => {
  if (!open) {
    markedUntilClose.value = false
    return
  }
  void store.load()
  if (!settingStore.get('Comfy.DeploymentSwitcher.Seen')) rememberSeen()
})

let pendingPoll: Promise<void> | undefined
const startPoll = useIntervalFn(
  () => {
    if (pendingPoll) return
    pendingPoll = store.load().finally(() => {
      pendingPoll = undefined
    })
  },
  DEPLOYMENT_START_POLL_MS,
  { immediate: false },
)
watch(
  () =>
    (isOpen.value && isAnyStarting.value) ||
    pickedRow.value?.tone === 'pending',
  (polling) => (polling ? startPoll.resume() : startPoll.pause()),
  { immediate: true },
)

const hasNoPick = computed(() => noPickReason.value !== null)
const isDefaultProjectPickGone = computed(
  () => isDefaultProject.value && goneDeployment.value === 'pick',
)
const currentTone = computed(() => pickedRow.value?.tone)
const isReady = computed(
  () =>
    !hasNoPick.value &&
    (currentTone.value === undefined || currentTone.value === 'ready'),
)
const statusLabel = computed(() => {
  if (hasNoPick.value) return hoverTooltip.value
  return isReady.value
    ? t(
        'deploymentSwitcher.triggerLabel',
        { deployment: currentLabel.value },
        { escapeParameter: false },
      )
    : t(
        'deploymentSwitcher.triggerLabelNotReady',
        { status: hoverTooltip.value },
        { escapeParameter: false },
      )
})
const triggerLabel = computed(() =>
  isNew.value
    ? t(
        'deploymentSwitcher.triggerLabelNew',
        { label: statusLabel.value },
        { escapeParameter: false },
      )
    : statusLabel.value,
)
function tooltipKey(): string {
  if (isReady.value) return 'deploymentSwitcher.currentTooltip'
  const action = pickedRow.value?.action
  if (action === 'start' || action === 'retry') {
    return currentTone.value === 'failed'
      ? 'deploymentSwitcher.failedStartTooltip'
      : 'deploymentSwitcher.stoppedStartTooltip'
  }
  return currentTone.value === 'stopped' &&
    pickedDeployment.value?.status === 'stopped'
    ? 'deploymentSwitcher.stoppedTooltip'
    : 'deploymentSwitcher.notReadyTooltip'
}
const hoverTooltip = computed(() => {
  if (noPickReason.value === 'noTargets') {
    const project = projectsStore.selectedProject
    return t(
      can('project.deployments', 'write')
        ? 'deploymentSwitcher.projectNoTargetsCanAdd'
        : 'deploymentSwitcher.projectNoTargets',
      { project: project ? projectLabel(project) : '' },
      { escapeParameter: false },
    )
  }
  if (noPickReason.value === 'needsPick') {
    return t('deploymentSwitcher.pickNeeded')
  }
  if (noPickReason.value === 'pickGone') {
    return t('deploymentSwitcher.pickGone')
  }
  if (isDefaultProjectPickGone.value) {
    return t('deploymentSwitcher.defaultProjectPickGone')
  }
  return t(
    tooltipKey(),
    { deployment: currentLabel.value },
    { escapeParameter: false },
  )
})

function report(summary: string, refusal: DeploymentSwitchOutcome) {
  if (refusal === null) return
  switchingTo.value = null
  if (refusal === DEPLOYMENT_SWITCH_CANCELED) return
  isOpen.value = false
  useToast().error(summary, { description: refusal, duration: 8000 })
}

async function confirmSwitchTo(
  deployment: string,
  prompt?: UnsavedWorkPrompt,
): Promise<boolean> {
  if (unsavedWorkflows().length > 0) isOpen.value = false
  return confirmUnsavedWorkBeforeSwitch(deployment, prompt)
}

function menuRepickSnapshot() {
  return {
    repick: store.needsPickAfterSwitch,
    optionCount: store.deployments.length + (store.sharedCloudAllowed ? 1 : 0),
  }
}

function recordMenuRepick(
  { repick, optionCount }: ReturnType<typeof menuRepickSnapshot>,
  confirmed: boolean,
) {
  if (!repick) return
  trackRunTargetRepicked({
    source: 'menu',
    optionCount,
    outcome: confirmed ? 'picked' : 'not_now',
  })
}

async function choose(deploymentId: string | null) {
  trackDeploymentSwitchClicked('run_on', deploymentId)
  const snapshot = menuRepickSnapshot()
  const confirmed = await confirmSwitchTo(targetLabel(deploymentId))
  recordMenuRepick(snapshot, confirmed)
  if (!confirmed) return
  switchingTo.value = deploymentId ?? COMFY_CLOUD_ROW
  report(
    t('deploymentSwitcher.failedToSwitch'),
    await withoutLeavePrompt(() => store.pick(deploymentId)),
  )
}

async function follow(deploymentId: string) {
  const snapshot = menuRepickSnapshot()
  const reloads = deploymentId !== pickedDeployment.value?.deployment_id
  if (reloads) trackDeploymentSwitchClicked('run_on', deploymentId)
  const confirmed =
    !reloads || (await confirmSwitchTo(targetLabel(deploymentId)))
  recordMenuRepick(snapshot, confirmed)
  if (!confirmed) return
  switchingTo.value = deploymentId
  report(
    t('deploymentSwitcher.failedToSwitch'),
    await withoutLeavePrompt(() => store.followWorkspace()),
  )
}

async function changeDefault(deploymentId: string | null) {
  const reloads = store.defaultMovesThisBrowser(deploymentId)
  if (reloads) trackDeploymentSwitchClicked('run_on', deploymentId)
  if (reloads && !(await confirmSwitchTo(targetLabel(deploymentId)))) return
  switchingTo.value = null
  report(
    t('deploymentSwitcher.failedToSetDefault'),
    await withoutLeavePrompt(() => store.setDefault(deploymentId)),
  )
}

const SHOWN_STAGES: ReadonlySet<BuildStage> = new Set(['building', 'deploying'])

const buildStatus = computed(() => {
  const current = build.value
  if (!current || !SHOWN_STAGES.has(current.stage)) return null
  const stage =
    current.stage === 'building'
      ? t(
          'platformFrame.buildingBuild',
          {
            build:
              buildingName(current) ||
              t('deploymentSwitcher.newDeploymentName'),
          },
          { escapeParameter: false },
        )
      : t(
          'platformFrame.deploying',
          { deployment: current.deploymentName },
          { escapeParameter: false },
        )
  const progress = current.stage === 'building' ? current.progress : null
  const step = progress ? t('platformFrame.buildStep', progress) : null
  return { stage, step, text: step ? `${stage} ${step}` : stage }
})

const triggerTooltip = computed(() =>
  isOpen.value ? '' : (buildStatus.value?.text ?? hoverTooltip.value),
)

const triggerName = computed(() => {
  if (hasNoPick.value) return undefined
  if (pickedDeploymentId.value === null) {
    return t('deploymentSwitcher.comfyCloud')
  }
  const picked = pickedDeployment.value
  return picked?.deployment_name || picked?.build_name
})

const triggerBuild = computed(() => {
  const picked = pickedDeployment.value
  if (hasNoPick.value || !picked?.deployment_name || !picked.build_name) {
    return undefined
  }
  return picked.release_version === undefined
    ? picked.build_name
    : t(
        'deploymentSwitcher.deployment',
        { build: picked.build_name, version: picked.release_version },
        { escapeParameter: false },
      )
})

const switcher = useTemplateRef<HTMLElement>('switcher')

function focusTrigger() {
  switcher.value?.querySelector('button')?.focus()
}

function closeToTrigger() {
  if (isSwitching.value) return
  isOpen.value = false
  focusTrigger()
}

function createCustomDeployment() {
  if (frames.isAvailable()) focusTrigger()
  const projectId = isNonDefaultProject.value
    ? projectsStore.selectedProject?.id
    : undefined
  const app = useApp()
  const empty = app.isGraphReady && app.rootGraph.nodes.length === 0
  const request = empty ? { step: 'new' as const } : NEW_DEPLOYMENT_FOR_WORKFLOW
  if (
    frames.open(
      { ...request, projectId, canvas: empty ? 'empty' : 'workflow' },
      'run_on_row',
    )
  )
    return
  void openCreateCustomDeploymentDialog()
}

function updateDeployment(deploymentId: string) {
  focusTrigger()
  isOpen.value = false
  frames.open({ step: 'update', deploymentId }, 'pencil')
}

function reload() {
  return reloadOntoCurrent(confirmSwitchTo)
}
</script>
