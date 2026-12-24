<template>
  <template v-if="hasHeaderBanner">
    <div
      v-if="notice"
      role="status"
      class="flex w-0 min-w-full items-start gap-2 px-2 py-1.5 text-xs text-muted-foreground"
      data-testid="deployment-switcher-notice"
    >
      <i
        v-if="notice.showIcon"
        class="mt-px icon-[lucide--triangle-alert] size-3.5 text-warning"
        aria-hidden="true"
        data-testid="deployment-switcher-notice-icon"
      />
      <span class="text-pretty">{{ notice.text }}</span>
    </div>
    <template v-if="changeSinceBootMessage">
      <p
        role="status"
        class="m-0 w-0 min-w-full px-2 py-1.5 text-xs text-pretty text-muted-foreground"
        data-testid="deployment-switcher-changed"
      >
        {{ changeSinceBootMessage }}
      </p>
      <MenuItem
        :class="switcherItemClass"
        data-testid="deployment-switcher-reload"
        :disabled="isSwitching"
        @select="emit('reload')"
      >
        <i
          class="icon-[lucide--refresh-cw] size-3.5 text-muted-foreground"
          aria-hidden="true"
        />
        {{ $t('deploymentSwitcher.reload') }}
      </MenuItem>
    </template>
    <MenuSeparator />
  </template>
  <template v-for="section in listedSections" :key="section.key">
    <MenuLabel
      :id="section.labelId"
      :class="cn('px-2 pb-1', section.labelClass)"
    >
      {{ section.label }}
    </MenuLabel>
    <DropdownMenuRadioGroup
      :model-value="pickedValue"
      :aria-labelledby="section.labelId"
    >
      <DeploymentSwitcherRow
        v-for="row in section.rows"
        :key="row.value"
        :value="row.value"
        :title="row.title"
        :deployment="row.name"
        :detail="row.detail"
        :tooltip="row.tooltip"
        :tone="row.tone"
        :note="row.note"
        :action-label="row.actionLabel"
        :action-icon="row.actionIcon"
        :problem="row.problem"
        :muted="row.muted"
        :switching="row.switching"
        :progress="row.progress"
        :disabled="row.disabled"
        :unpickable="row.unpickable"
        :data-focus-row="row.value"
        :aria-label="row.ariaLabel"
        :data-testid="row.testId"
        :edit-label="row.editLabel"
        :open-label="row.openLabel"
        @select="chooseRow($event, row)"
        @edit="updateRow(row)"
        @open="openBuildPage"
      />
    </DropdownMenuRadioGroup>
  </template>
  <p
    v-if="!listsDeployments"
    class="m-0 w-0 min-w-full px-2 py-1.5 text-xs text-pretty text-muted-foreground"
    data-testid="deployment-switcher-empty"
  >
    {{ emptyText }}
  </p>
  <MenuSeparator v-else />
  <DeploymentSwitcherDefaultMenu
    v-if="showDefaultMenu"
    :disabled="isSwitching"
    :clear-only="!onTeamPlan"
    @set-default="emit('setDefault', $event)"
  />
  <DeploymentSwitcherBuildAction
    :has-deployments="deployments.length > 0"
    :can-create="can('project.deployments', 'write')"
    @create-custom-deployment="emit('createCustomDeployment')"
  />
  <template v-if="deployments.length > 0">
    <MenuSeparator />
    <p
      class="m-0 w-0 min-w-full px-2 py-1.5 text-xs text-pretty text-muted-foreground"
    >
      {{ switchingNote }}
    </p>
  </template>
</template>

<script setup lang="ts">
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuLabel from '@comfyorg/design-system/menu/MenuLabel'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { cn } from '@comfyorg/tailwind-utils'
import { useTimestamp } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { DropdownMenuRadioGroup } from 'reka-ui'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import DeploymentSwitcherBuildAction from '@/platform/workspace/components/DeploymentSwitcherBuildAction.vue'
import DeploymentSwitcherDefaultMenu from '@/platform/workspace/components/DeploymentSwitcherDefaultMenu.vue'
import DeploymentSwitcherRow from '@/platform/workspace/components/DeploymentSwitcherRow.vue'
import { switcherItemClass } from '@/platform/workspace/components/deploymentSwitcherStyles'
import { useDeploymentLabels } from '@/platform/workspace/composables/useDeploymentLabels'
import type { DeploymentRow } from '@/platform/workspace/composables/useDeploymentRows'
import { useDeploymentRows } from '@/platform/workspace/composables/useDeploymentRows'
import { useKeepRowFocus } from '@/platform/workspace/composables/useKeepRowFocus'
import { switchReloadNote } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import type { DeploymentRowAction } from '@/platform/workspace/deploymentStartState'
import { buildRowProgress } from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'
import {
  platformSurfaceLink,
  platformLinkWindowFeatures,
} from '@/platform/workspace/utils/platformLink'

const STOPPED_PICK_ACTIONS = new Set<DeploymentRowAction>([
  'start',
  'retry',
  'open',
])

const { switchingTo, onTeamPlan, canSetBudgets } = defineProps<{
  switchingTo: string | null
  onTeamPlan: boolean
  canSetBudgets: boolean
}>()

const emit = defineEmits<{
  choose: [deploymentId: string | null]
  follow: [deploymentId: string]
  reload: []
  setDefault: [deploymentId: string | null]
  createCustomDeployment: []
  updateDeployment: [deploymentId: string]
}>()

const { t } = useI18n()
const { can, canAddDeployment } = useProjectPermissions()
const {
  deployments,
  pickedDeploymentId,
  defaultDeploymentId,
  goneDefaultDeploymentId,
  goneDeployment,
  canSetDefault,
  isSwitching,
  followsWorkspace,
  isDefaultProject,
  isNonDefaultProject,
  noPickReason,
} = storeToRefs(useDeploymentPickStore())
const { currentLabel, changeSinceBootMessage } = useDeploymentLabels()
const { sections, pickedValue, pickedRow, buildingValue, listsDeployments } =
  useDeploymentRows(() => canSetBudgets)
const startStore = useDeploymentStartStore()
const sectionLabelId = useId()
const frames = usePlatformFrameStore()
const updatesInEditor = computed(() => frames.isAvailable())
const now = useTimestamp({ interval: 30_000 })
useKeepRowFocus(sections)

const listedSections = computed(() =>
  sections.value.map((section, index) => ({
    ...section,
    labelId: `${sectionLabelId}-${section.key}`,
    labelClass: index === 0 ? 'pt-1.5' : 'pt-2.5',
    rows: section.rows.map(listedRow),
  })),
)

function listedRow(row: DeploymentRow) {
  const build = buildParts(row)
  const unpickable = row.action === 'none'
  const opensNothing = unpickable && !build.editLabel && !build.progress
  return {
    ...row,
    ...build,
    testId: `deployment-row-${row.deploymentId ?? 'cloud'}`,
    muted: row.action !== 'pick' && !isSwitching.value,
    switching: isSwitching.value && switchingTo === row.value,
    disabled: isSwitching.value || opensNothing,
    unpickable,
  }
}

function buildParts(row: DeploymentRow) {
  const build = frames.build
  const building =
    build !== null &&
    row.deploymentId !== null &&
    row.deploymentId === buildingValue.value
  if (!building)
    return { progress: null, openLabel: null, editLabel: updateLabel(row) }
  return {
    progress: buildRowProgress(build, now.value),
    openLabel: openLabel(row),
    editLabel: null,
  }
}

function updateLabel(row: DeploymentRow): string | null {
  if (
    !updatesInEditor.value ||
    !row.updatable ||
    !can('project.deployments', 'write')
  )
    return null
  return t(
    'platformFrame.updateDeployment',
    { deployment: row.title },
    { escapeParameter: false },
  )
}
function openLabel(row: DeploymentRow): string {
  return t(
    'deploymentSwitcher.openBuildOnPlatform',
    { deployment: row.title },
    { escapeParameter: false },
  )
}

const defaultGone = computed(() => goneDefaultDeploymentId.value !== null)
const workspaceDefaultOffered = computed(() =>
  isNonDefaultProject.value
    ? false
    : pendingServerFact(
        'BE-28181',
        canSetDefault.value &&
          (onTeamPlan ||
            defaultDeploymentId.value !== null ||
            defaultGone.value),
      ),
)

const showDefaultMenu = computed(
  () =>
    workspaceDefaultOffered.value &&
    (deployments.value.length > 0 || defaultGone.value),
)
const emptyText = computed(() => {
  if (noPickReason.value === 'noTargets') {
    return canAddDeployment()
      ? t('deploymentSwitcher.projectNoDeploymentsCanAdd')
      : t('deploymentSwitcher.projectNoDeployments')
  }
  return isNonDefaultProject.value
    ? t('deploymentSwitcher.projectEmpty')
    : t('deploymentSwitcher.noDeployments')
})

type SwitcherNotice = { text: string; showIcon: boolean }

function noPickNotice(reason: string): SwitcherNotice | null {
  if (reason === 'needsPick') {
    return { text: t('deploymentSwitcher.pickNeeded'), showIcon: true }
  }
  if (reason === 'pickGone') {
    return { text: t('deploymentSwitcher.pickGone'), showIcon: true }
  }
  return null
}

function gonePickNotice(): SwitcherNotice {
  return isDefaultProject.value
    ? { text: t('deploymentSwitcher.defaultProjectPickGone'), showIcon: false }
    : { text: t('deploymentSwitcher.pickGone'), showIcon: true }
}

const notice = computed<SwitcherNotice | null>(() => {
  if (noPickReason.value !== null) return noPickNotice(noPickReason.value)
  if (goneDeployment.value === 'pick') return gonePickNotice()
  const picked = pickedRow.value
  if (picked && STOPPED_PICK_ACTIONS.has(picked.action)) {
    const key =
      picked.tone === 'failed'
        ? 'deploymentSwitcher.pickFailed'
        : 'deploymentSwitcher.pickStopped'
    return {
      text: t(
        key,
        { deployment: currentLabel.value },
        { escapeParameter: false },
      ),
      showIcon: true,
    }
  }
  if (goneDeployment.value !== 'default') return null
  const defaultKey =
    workspaceDefaultOffered.value && onTeamPlan
      ? 'deploymentSwitcher.defaultGoneOwner'
      : 'deploymentSwitcher.defaultGone'
  return { text: t(defaultKey), showIcon: true }
})

const hasHeaderBanner = computed(() =>
  Boolean(notice.value || changeSinceBootMessage.value),
)

const switchingNote = computed(switchReloadNote)

function chooseRow(event: Event, row: DeploymentRow) {
  if (row.action === 'pick') {
    choose(event, row.deploymentId)
    return
  }
  if (row.deploymentId === null) return
  if (row.action === 'open') {
    openDeploymentPage(row.deploymentId)
    return
  }
  event.preventDefault()
  if (row.action === 'none') return
  void startStore.start(row.deploymentId)
}

function updateRow(row: DeploymentRow) {
  if (row.deploymentId !== null) emit('updateDeployment', row.deploymentId)
}

function openDeploymentPage(deploymentId: string) {
  openOnPlatform(`/profile/deployments/${encodeURIComponent(deploymentId)}`)
}

function openBuildPage() {
  const build = frames.build
  if (!build) return
  if (build.stage !== 'building' && build.deploymentId) {
    openDeploymentPage(build.deploymentId)
    return
  }
  openOnPlatform(
    `/profile/builds/${encodeURIComponent(build.buildId)}/releases/${encodeURIComponent(build.releaseId)}`,
  )
}

function openOnPlatform(path: `/${string}`) {
  window.open(
    platformSurfaceLink(path, 'deployment-switcher'),
    '_blank',
    platformLinkWindowFeatures(),
  )
}

function choose(event: Event, deploymentId: string | null) {
  if (
    deploymentId !== null &&
    deploymentId === defaultDeploymentId.value &&
    !followsWorkspace.value &&
    (noPickReason.value === null || deploymentId !== pickedDeploymentId.value)
  ) {
    event.preventDefault()
    emit('follow', deploymentId)
    return
  }
  if (
    noPickReason.value === null &&
    deploymentId === pickedDeploymentId.value
  ) {
    return
  }
  event.preventDefault()
  emit('choose', deploymentId)
}
</script>
