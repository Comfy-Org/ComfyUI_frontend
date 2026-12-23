import { partition } from 'es-toolkit'
import { storeToRefs } from 'pinia'
import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatCredits } from '@/base/credits/comfyCredits'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { ownerBudgetRefusalKey } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { formatResetDate } from '@/platform/workflowErrors/errorCatalog/promptErrorResolver'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type { DeploymentCompatibilityMark } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { useDeploymentCompatibility } from '@/platform/workspace/composables/useDeploymentCompatibility'
import type { DeploymentRowLabels } from '@/platform/workspace/composables/useDeploymentLabels'
import {
  COMFY_CLOUD_ROW,
  deploymentStatusTone,
  useDeploymentLabels,
} from '@/platform/workspace/composables/useDeploymentLabels'
import type {
  DeploymentRowAction,
  DeploymentRowReason,
  DeploymentStart,
  DeploymentStartRefusal,
  DeploymentStartRefused,
} from '@/platform/workspace/deploymentStartState'
import {
  deploymentRowAction,
  deploymentRowReason,
} from '@/platform/workspace/deploymentStartState'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import {
  isInFlight,
  isSupersededUpdate,
} from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { recommendedDeploymentId } from '@/platform/workspace/recommendedDeployment'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'

type DeploymentSectionKey = 'runOn' | 'current' | 'compatible' | 'incompatible'

interface MarkedRow {
  value: string
  mark: DeploymentCompatibilityMark | null
}

interface DeploymentStartProblem {
  summary: string
  message: string | null
  fix: string
}

/** One row of the Run on menu, ready to render. */
export interface DeploymentRow extends DeploymentRowLabels, MarkedRow {
  note: string | null
  action: DeploymentRowAction
  actionLabel: string | null
  actionIcon: string | null
  ariaLabel: string | undefined
  problem: DeploymentStartProblem | null
  updatable: boolean
}

interface DeploymentSection<Row> {
  key: DeploymentSectionKey
  rows: Row[]
}

const SECTION_LABEL_KEYS: Record<DeploymentSectionKey, string> = {
  runOn: 'deploymentSwitcher.runOn',
  current: 'deploymentSwitcher.runningOn',
  compatible: 'deploymentSwitcher.compatibleEnvironments',
  incompatible: 'deploymentSwitcher.incompatibleEnvironments',
}

const ACTION_KEYS: Partial<
  Record<
    DeploymentRowAction,
    { label: string; ariaLabel: string; icon?: string }
  >
> = {
  start: {
    label: 'deploymentSwitcher.start',
    ariaLabel: 'deploymentSwitcher.startLabel',
  },
  retry: {
    label: 'deploymentSwitcher.retry',
    ariaLabel: 'deploymentSwitcher.retryLabel',
  },
  open: {
    label: 'deploymentSwitcher.start',
    ariaLabel: 'deploymentSwitcher.startOnPlatformLabel',
    icon: 'icon-[lucide--arrow-up-right]',
  },
}

const FIX_KEYS: Record<DeploymentStartRefusal, string> = {
  noCredits: 'deploymentSwitcher.startFix.noCredits',
  tooManyRunning: 'deploymentSwitcher.startFix.tooManyRunning',
  unavailable: 'deploymentSwitcher.startFix.unavailable',
  failed: 'deploymentSwitcher.startFix.failed',
}

const REASON_KEYS: Record<DeploymentRowReason, string> = {
  stopped: 'deploymentSwitcher.reason.stopped',
  failed: 'deploymentSwitcher.reason.failed',
  starting: 'deploymentSwitcher.reason.starting',
  startElsewhere: 'deploymentSwitcher.reason.startElsewhere',
  notReady: 'deploymentSwitcher.reason.notReady',
}

/** The followed update still building for this ready deployment, or null. */
export function followedUpdateOf(
  build: FollowedBuild | null,
  deployment: WorkspaceDeployment,
): FollowedBuild | null {
  if (
    !build ||
    !isInFlight(build) ||
    build.kind !== 'update' ||
    build.deploymentId !== deployment.deployment_id ||
    deploymentStatusTone(deployment.status) !== 'ready' ||
    deployment.release_id === build.releaseId ||
    (deployment.build_id === build.buildId &&
      isSupersededUpdate(build, deployment))
  ) {
    return null
  }
  return build
}

/**
 * Puts the picked row first in one Run on list or, once every row is marked
 * and the marks disagree, alone above the compatible and incompatible rows.
 */
export function sectionRows<Row extends MarkedRow>(
  rows: readonly Row[],
  pickedValue: string,
): DeploymentSection<Row>[] {
  const [current, others] = partition(rows, (row) => row.value === pickedValue)
  const runs = (row: Row) => row.mark?.kind === 'runs'
  const marksDisagree =
    rows.every((row) => row.mark !== null) &&
    rows.some(runs) &&
    !rows.every(runs)
  if (!marksDisagree) return [{ key: 'runOn', rows: [...current, ...others] }]
  const [compatible, incompatible] = partition(others, runs)
  const sections: DeploymentSection<Row>[] = [
    { key: 'current', rows: current },
    { key: 'compatible', rows: compatible },
    { key: 'incompatible', rows: incompatible },
  ]
  return sections.filter((section) => section.rows.length > 0)
}

/**
 * The Run on menu's rows under their headings, and the picked row's value.
 * Only a ready deployment can be picked. One the listing says can start
 * offers Start, in place when the `deployment_start_enabled` flag is on and on
 * the Developer Platform when it is off. Any row but the current one that
 * cannot be picked says why.
 */
export function useDeploymentRows(
  canSetBudgets: MaybeRefOrGetter<boolean> = false,
) {
  const { t, locale } = useI18n()
  const { flags } = useFeatureFlags()
  const {
    deployments,
    pickedDeployment,
    pickedDeploymentId,
    sharedCloudAllowed,
    noPickReason,
  } = storeToRefs(useDeploymentPickStore())
  const { starts } = storeToRefs(useDeploymentStartStore())
  const { deploymentRowLabels, deploymentFullLabel } = useDeploymentLabels()
  const { markFor } = useDeploymentCompatibility()
  const frames = usePlatformFrameStore()

  function text(key: string, label: string): string {
    return t(key, { deployment: label }, { escapeParameter: false })
  }

  function nodeList(nodeTypes: string[]): string {
    return new Intl.ListFormat(locale.value).format(nodeTypes)
  }

  function compatibilityNote(
    mark: DeploymentCompatibilityMark | null,
    deployment: string,
  ): string | null {
    if (mark?.kind === 'missing') {
      return t(
        'deploymentSwitcher.missingNodesNamed',
        { deployment, nodes: nodeList(mark.nodeTypes) },
        { escapeParameter: false },
      )
    }
    if (mark?.kind !== 'unknown') return null
    return t(
      'deploymentSwitcher.notCheckedNamed',
      { deployment },
      { escapeParameter: false },
    )
  }

  function compatibilityAfterReason(
    mark: DeploymentCompatibilityMark | null,
  ): string | null {
    if (mark?.kind === 'missing') {
      return t(
        'deploymentSwitcher.missingNodesAfterReason',
        { nodes: nodeList(mark.nodeTypes) },
        { escapeParameter: false },
      )
    }
    if (mark?.kind !== 'unknown') return null
    return t('deploymentSwitcher.notCheckedAfterReason')
  }

  function note(
    mark: DeploymentCompatibilityMark | null,
    label: string,
    reason: string | null,
  ): string | null {
    if (reason === null) return compatibilityNote(mark, label)
    const compatibility = compatibilityAfterReason(mark)
    return compatibility === null ? reason : `${reason} ${compatibility}`
  }

  function problemFor(
    label: string,
    start: DeploymentStart | undefined,
  ): DeploymentStartProblem | null {
    if (start?.phase !== 'refused') return null
    return {
      summary: text('deploymentSwitcher.startFailed', label),
      message: start.message,
      fix: fixFor(start),
    }
  }

  function credits(value: number): string {
    return formatCredits({
      value,
      locale: locale.value,
      numberOptions: { minimumFractionDigits: 0, maximumFractionDigits: 0 },
    })
  }

  function fixFor(refused: DeploymentStartRefused): string {
    if (refused.reason !== 'budget') return t(FIX_KEYS[refused.reason])
    const line = refused.budgetLine
    if ('owner' in line) {
      const { owner } = line
      return t(
        ownerBudgetRefusalKey(owner.cap, {
          canSetBudgets: toValue(canSetBudgets),
        }),
        {
          spent: credits(owner.spentCredits),
          limit: credits(owner.limitCredits),
          resetDate: formatResetDate(owner.resetsAt),
        },
      )
    }
    return t(line.key, {
      resetDate:
        line.resetsAt === undefined
          ? undefined
          : formatResetDate(line.resetsAt),
    })
  }

  function actionFor(
    action: DeploymentRowAction,
    label: string,
  ): Pick<
    DeploymentRow,
    'action' | 'actionLabel' | 'actionIcon' | 'ariaLabel'
  > {
    const keys = ACTION_KEYS[action]
    if (!keys) {
      return {
        action,
        actionLabel: null,
        actionIcon: null,
        ariaLabel: undefined,
      }
    }
    return {
      action,
      actionLabel: t(keys.label),
      actionIcon: keys.icon ?? null,
      ariaLabel: text(keys.ariaLabel, label),
    }
  }

  const recommendedValue = computed(() => {
    const picked = pickedDeployment.value
    if (picked === null || picked.status === 'ready') return null
    return (
      recommendedDeploymentId(
        deployments.value,
        markFor,
        picked.deployment_id,
      ) ?? (sharedCloudAllowed.value ? COMFY_CLOUD_ROW : null)
    )
  })

  function switchOffer(value: string): Pick<DeploymentRow, 'actionLabel'> {
    return {
      actionLabel:
        value === recommendedValue.value
          ? t('deploymentSwitcher.workflowNeedsDeployment.switch')
          : null,
    }
  }

  function cloudRow(): DeploymentRow {
    const mark = markFor(null)
    const label = deploymentFullLabel(null)
    return {
      ...deploymentRowLabels(null),
      mark,
      note: note(mark, label, null),
      ...actionFor('pick', label),
      ...switchOffer(COMFY_CLOUD_ROW),
      problem: null,
      updatable: false,
    }
  }

  function deploymentRow(deployment: WorkspaceDeployment): DeploymentRow {
    const labels = deploymentRowLabels(deployment)
    const label = deploymentFullLabel(deployment)
    const mark = markFor(deployment.deployment_id)
    const start = starts.value.get(deployment.deployment_id)
    const action = deploymentRowAction(deployment, start, {
      startOffered: flags.deploymentStartEnabled,
    })
    const isStarting = start?.phase === 'requested'
    const followedBuild = start ? null : followedBuildOf(deployment)
    const followedUpdate = start
      ? null
      : followedUpdateOf(frames.build, deployment)
    const reason =
      deployment.deployment_id === pickedDeploymentId.value
        ? null
        : followedBuild
          ? 'notReady'
          : deploymentRowReason(deployment, action, start)
    return {
      ...labels,
      ...(followedBuild ? buildLabels(label, followedBuild) : {}),
      ...(followedUpdate
        ? updateLabels(label, deployment, followedUpdate)
        : {}),
      ...(isStarting
        ? {
            detail: t('deploymentSwitcher.status.starting'),
            tone: 'pending' as const,
          }
        : {}),
      mark,
      note: note(
        mark,
        label,
        reason === null ? null : text(REASON_KEYS[reason], label),
      ),
      ...actionFor(action, label),
      ...(action === 'pick' ? switchOffer(labels.value) : {}),
      problem: problemFor(label, start),
      updatable: true,
    }
  }

  function buildStage(build: FollowedBuild): string {
    return t(
      build.stage === 'building'
        ? 'deploymentSwitcher.status.building'
        : 'deploymentSwitcher.status.deploying',
    )
  }

  function followedBuildOf(
    deployment: WorkspaceDeployment,
  ): FollowedBuild | null {
    const build = frames.build
    if (
      !build ||
      !isInFlight(build) ||
      deploymentStatusTone(deployment.status) !== 'pending'
    ) {
      return null
    }
    return deployment.deployment_id === buildingValue.value ? build : null
  }

  function buildLabels(
    label: string,
    build: FollowedBuild,
  ): Pick<DeploymentRow, 'detail' | 'tooltip' | 'tone'> {
    const detail = buildStage(build)
    return {
      detail,
      tooltip: t(
        'deploymentSwitcher.labelWithDetail',
        { label, detail },
        { escapeParameter: false },
      ),
      tone: 'pending',
    }
  }

  function updateLabels(
    label: string,
    deployment: WorkspaceDeployment,
    build: FollowedBuild,
  ): Pick<DeploymentRow, 'detail' | 'tooltip'> {
    const runsUnknownRelease =
      build.previousReleaseId !== null &&
      deployment.release_id !== build.previousReleaseId
    const detail =
      deployment.release_version === undefined ||
      deployment.release_version === build.version ||
      runsUnknownRelease
        ? t('deploymentSwitcher.updatingTo', { next: build.version })
        : t('deploymentSwitcher.updatingVersion', {
            version: deployment.release_version,
            next: build.version,
          })
    return {
      detail: t('deploymentSwitcher.status.updating'),
      tooltip: t(
        'deploymentSwitcher.labelWithDetail',
        { label, detail },
        { escapeParameter: false },
      ),
    }
  }

  function listedBuildDeploymentId(build: FollowedBuild): string | undefined {
    if (!build.deploymentName) return undefined
    return deployments.value.find(
      (d) =>
        d.release_id === build.releaseId &&
        d.deployment_name === build.deploymentName,
    )?.deployment_id
  }

  const buildingValue = computed(() => {
    const build = frames.build
    if (!build || !isInFlight(build)) return undefined
    return build.deploymentId || listedBuildDeploymentId(build)
  })

  function unlistedBuildRow(
    build: FollowedBuild,
    value: string,
  ): DeploymentRow {
    const label =
      build.deploymentName || t('deploymentSwitcher.newDeploymentName')
    return {
      value,
      deploymentId: value,
      title: label,
      name: null,
      detail: buildStage(build),
      tooltip: text(
        build.stage === 'building'
          ? 'platformFrame.building'
          : 'platformFrame.deploying',
        label,
      ),
      tone: 'pending',
      mark: null,
      note: text(REASON_KEYS.notReady, label),
      ...actionFor('none', label),
      problem: null,
      updatable: true,
    }
  }

  const unlistedBuildRows = computed(() => {
    const value = buildingValue.value
    const build = frames.build
    if (value === undefined || !build) return []
    if (deployments.value.some((d) => d.deployment_id === value)) return []
    return [unlistedBuildRow(build, value)]
  })

  const rows = computed(() => [
    ...(sharedCloudAllowed.value ? [cloudRow()] : []),
    ...deployments.value.map(deploymentRow),
    ...unlistedBuildRows.value,
  ])

  const pickedValue = computed(() =>
    noPickReason.value !== null
      ? ''
      : (pickedDeploymentId.value ?? COMFY_CLOUD_ROW),
  )

  const sections = computed(() =>
    sectionRows(rows.value, pickedValue.value).map((section) => ({
      ...section,
      label: t(SECTION_LABEL_KEYS[section.key]),
    })),
  )

  const pickedRow = computed(() =>
    noPickReason.value === null && pickedDeployment.value
      ? deploymentRow(pickedDeployment.value)
      : null,
  )
  const isAnyStarting = computed(
    () =>
      isInFlight(frames.build) ||
      rows.value.some((row) => row.tone === 'pending'),
  )

  const listsDeployments = computed(
    () => deployments.value.length > 0 || unlistedBuildRows.value.length > 0,
  )

  return {
    sections,
    pickedValue,
    pickedRow,
    isAnyStarting,
    buildingValue,
    listsDeployments,
  }
}
