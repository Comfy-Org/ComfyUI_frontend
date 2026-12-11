<template>
  <SwitchDeploymentCard
    v-if="offer.kind === 'switch'"
    :choices="offer.choices"
    :missing="missing"
    @create-clicked="trackBuildOfferClicked(shownAs('create'))"
    @switch-clicked="trackBuildOfferClicked(shownAs('switch'))"
  />
  <CustomDeploymentCard
    v-else
    :pitch="pitch"
    hands-over-workflow
    :offers-agent="false"
    :frame-request="NEW_DEPLOYMENT_FOR_WORKFLOW"
    :frame-entry="entry"
    @platform-clicked="createClicked"
  />
</template>

<script setup lang="ts">
import type {
  CustomDeploymentEntry,
  CustomDeploymentOfferKind
} from '@comfyorg/telemetry/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import CustomDeploymentCard from '@/platform/workspace/components/CustomDeploymentCard.vue'
import SwitchDeploymentCard from '@/platform/workspace/components/SwitchDeploymentCard.vue'
import { useDeploymentCompatibility } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { customDeploymentPitch } from '@/platform/workspace/customDeploymentPitch'
import type {
  CustomDeploymentPitch,
  MissingItemsRow
} from '@/platform/workspace/customDeploymentPitch'
import type { MissingBuildModel } from '@/platform/workspace/deploymentBuildBrief'
import {
  missingModelsOf,
  missingPacksOf,
  nodesNeedingDeployment
} from '@/platform/workspace/missingForDeployment'
import { openWorkflowForCheck } from '@/platform/workspace/openWorkflowForCheck'
import {
  trackBuildOfferClicked,
  trackDeploymentLinkClicked
} from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import type { BuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { watchBuildOfferShown } from '@/platform/workspace/platformFrame/watchBuildOfferShown'
import { NEW_DEPLOYMENT_FOR_WORKFLOW } from '@/platform/workspace/platformFrame/platformFrameWaysIn'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import {
  answersForWorkflow,
  canSwitchTo,
  inSwitchOrder,
  workflowDeploymentOffer
} from '@/platform/workspace/workflowDeploymentOffer'
import type {
  CheckOutcome,
  WorkflowDeploymentOffer
} from '@/platform/workspace/workflowDeploymentOffer'

const { entry = 'workflow_dialog' } = defineProps<{
  entry?: CustomDeploymentEntry
}>()

const { t } = useI18n()
const { markFor, failedCheckNodeTypes } = useDeploymentCompatibility()
const missingModelStore = useMissingModelStore()
const workflowStore = useWorkflowStore()
const openedRootGraphId = workflowStore.activeWorkflow?.graph?.id
const missingNodes = nodesNeedingDeployment(
  openedRootGraphId === undefined
    ? []
    : (useMissingNodesErrorStore().missingNodesErrorFor(
        toRootGraphId(openedRootGraphId)
      )?.nodeTypes ?? [])
)
const packs = missingPacksOf(missingNodes)
const openedWorkflow = workflowStore.activeWorkflow
const models = computed<MissingBuildModel[]>((modelsWhenLastActive) =>
  modelsWhenLastActive && workflowStore.activeWorkflow !== openedWorkflow
    ? modelsWhenLastActive
    : missingModelsOf(viewedMissingModelCandidates())
)

function viewedMissingModelCandidates() {
  const rootGraphId = workflowStore.activeWorkflow?.graph?.id
  if (rootGraphId === undefined) return []
  return (
    missingModelStore.visibleMissingModelCandidatesFor(
      toRootGraphId(rootGraphId)
    ) ?? []
  )
}

const deploymentPickStore = useDeploymentPickStore()
const checkedWorkflow = openWorkflowForCheck(missingNodes)
const currentOffer = computed<WorkflowDeploymentOffer>(() =>
  workflowDeploymentOffer(
    deploymentPickStore.deployments,
    markFor,
    checkedWorkflow,
    checkOutcome()
  )
)

function checkOutcome(): CheckOutcome {
  return { failedCheckNodeTypes: failedCheckNodeTypes.value }
}
const savedOffer = computed<WorkflowDeploymentOffer>((saved) => {
  const current = currentOffer.value
  if (!saved) return current
  const keepSaved =
    workflowStore.activeWorkflow !== openedWorkflow ||
    (current.kind === 'unchecked' && checkStillPending()) ||
    (confirmedByCheck(saved) && fellBackToEditorList(current))
  return keepSaved ? saved : current
})
const offer = computed<WorkflowDeploymentOffer>(() =>
  savedOffer.value === currentOffer.value
    ? currentOffer.value
    : withCurrentDeployments(savedOffer.value, currentOffer.value)
)

function shownAs(kind: CustomDeploymentOfferKind): BuildOfferShown {
  const basis =
    kind === 'switch'
      ? 'check'
      : deploymentPickStore.deployments.length === 0
        ? 'no_builds'
        : offer.value.kind === 'noneRunIt'
          ? offer.value.basis
          : 'check'
  return { surface: 'dialog', offer: kind, basis }
}

watchBuildOfferShown(() =>
  !deploymentPickStore.isVisible ||
  (offer.value.kind === 'unchecked' &&
    deploymentPickStore.deployments.length > 0 &&
    checkStillPending())
    ? null
    : shownAs(offer.value.kind === 'switch' ? 'switch' : 'create')
)

function createClicked() {
  trackDeploymentLinkClicked('build_on_platform')
  trackBuildOfferClicked(shownAs('create'))
}

function withCurrentDeployments(
  saved: WorkflowDeploymentOffer,
  current: WorkflowDeploymentOffer
): WorkflowDeploymentOffer {
  if (saved.kind !== 'switch') return saved
  const choices = saved.choices.flatMap(({ deployment, mark }) => {
    const listed = deploymentPickStore.deployments.find(
      (d) =>
        d.deployment_id === deployment.deployment_id &&
        d.release_id === deployment.release_id
    )
    return listed ? [{ deployment: listed, mark }] : []
  })
  if (!choices.some(canSwitchTo)) return current
  return { kind: 'switch', choices: inSwitchOrder(choices) }
}

function confirmedByCheck(saved: WorkflowDeploymentOffer): boolean {
  return (
    saved.kind === 'switch' ||
    (saved.kind === 'noneRunIt' && saved.basis === 'check')
  )
}

function fellBackToEditorList(current: WorkflowDeploymentOffer): boolean {
  return current.kind === 'noneRunIt' && current.basis === 'editor_missing_list'
}

function checkStillPending(): boolean {
  if (!answersForWorkflow(markFor, checkedWorkflow)) return true
  return deploymentPickStore.deployments.some(
    (deployment) => markFor(deployment.deployment_id) === null
  )
}

function row(key: string, names: readonly string[]): MissingItemsRow[] {
  const [name, ...rest] = names
  if (name === undefined) return []
  return [
    {
      label: t(key, names.length),
      name,
      ...(rest.length > 0 && {
        more: t('deploymentSwitcher.workflowNeedsDeployment.more', {
          count: rest.length
        }),
        others: rest.join(', ')
      })
    }
  ]
}

const missing = computed<MissingItemsRow[]>(() => [
  ...row(
    'deploymentSwitcher.workflowNeedsDeployment.missingPacks',
    packs.flatMap((pack) => (pack.packId === null ? [] : [pack.packId]))
  ),
  ...row(
    'deploymentSwitcher.workflowNeedsDeployment.missingNodes',
    packs.flatMap((pack) => (pack.packId === null ? pack.nodeTypes : []))
  ),
  ...row(
    'deploymentSwitcher.workflowNeedsDeployment.missingModels',
    models.value.map((model) => model.name)
  )
])

const pitch = computed<CustomDeploymentPitch>(() => ({
  ...customDeploymentPitch(),
  title: t('deploymentSwitcher.workflowNeedsDeployment.createTitle'),
  body: t('deploymentSwitcher.workflowNeedsDeployment.createBody'),
  points: [
    t('deploymentSwitcher.customDeployment.pointNodes'),
    t('deploymentSwitcher.customDeployment.pointGpu'),
    t('deploymentSwitcher.workflowNeedsDeployment.pointBilling')
  ],
  platformLabel: t(
    'deploymentSwitcher.workflowNeedsDeployment.createCustomBuild'
  ),
  missing: missing.value
}))
</script>
