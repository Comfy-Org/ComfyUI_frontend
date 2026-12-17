<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatSize } from '@comfyorg/shared-frontend-utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'

import type { ActivityRow } from '@/workbench/extensions/agent/services/agent/agentActivityRows'
import { foldActivity } from '@/workbench/extensions/agent/services/agent/agentActivityRows'
import type {
  ActivityPart,
  PartState
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { isUnconfirmedCanvasWrite } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import {
  toolGlyph,
  toolLabel,
  toolUsesOutcomeCopy
} from '@/workbench/extensions/agent/services/agent/agentToolGlyph'

const { parts, live = false } = defineProps<{
  parts: readonly ActivityPart[]
  /** The turn is still running, so a newly mounted row is a real arrival. */
  live?: boolean
}>()

const { t } = useI18n()

const rows = computed(() => foldActivity(parts))

const LABEL = 'text-muted-foreground min-w-0 text-sm/5'
const LABEL_STREAMING = `${LABEL} agent-shimmer-text`

function labelClass(state: PartState): string {
  return state === 'streaming' ? LABEL_STREAMING : LABEL
}

function glyphOf(row: ActivityRow): string {
  return row.kind === 'thinking'
    ? 'icon-[lucide--brain]'
    : toolGlyph(row.name, row.state, row)
}

function skillLabel(
  row: Extract<ActivityRow, { kind: 'tool' }>,
  skill: string
): string {
  const activeLabel = t('agent.toolLoadingSkill', { skill })
  if (row.state === 'streaming') return activeLabel
  if (row.ok === true) return t('agent.toolLoadedSkill', { skill })
  if (row.ok === false) return t('agent.toolFailedSkill', { skill })
  return t('agent.toolOutcomeUnknown', { tool: activeLabel })
}

/**
 * The running label with what the CLI reports received: a whole percent once
 * the size is known and at least 1% has arrived, else the size received so
 * far, so the row never reads "0%".
 */
function downloadProgressLabel(
  row: Extract<ActivityRow, { kind: 'tool' }>,
  file: string
): string {
  const received = row.downloadBytes
  if (received === undefined) return t('agent.toolDownloadingModel', { file })
  const total = row.downloadTotalBytes
  if (total !== undefined) {
    const percent = Math.min(
      100,
      Number((BigInt(received) * 100n) / BigInt(total))
    )
    if (percent >= 1)
      return t('agent.toolDownloadingModelPercent', { file, percent })
  }
  if (received === 0) return t('agent.toolDownloadingModel', { file })
  return t('agent.toolDownloadingModelBytes', {
    file,
    size: formatSize(received)
  })
}

function downloadLabel(
  row: Extract<ActivityRow, { kind: 'tool' }>,
  file: string
): string {
  const activeLabel = t('agent.toolDownloadingModel', { file })
  if (row.state === 'streaming') return downloadProgressLabel(row, file)
  if (row.ok === true) return t('agent.toolDownloadedModel', { file })
  if (row.ok === false) return t('agent.toolFailedDownload', { file })
  return t('agent.toolOutcomeUnknown', { tool: activeLabel })
}

function settledToolLabel(row: Extract<ActivityRow, { kind: 'tool' }>): string {
  if (!toolUsesOutcomeCopy(row.name)) return toolLabel(row.name, row.state, t)
  const activeLabel = toolLabel(row.name, 'streaming', t)
  return t(row.ok === false ? 'agent.toolFailed' : 'agent.toolOutcomeUnknown', {
    tool: activeLabel
  })
}

type ToolRow = Extract<ActivityRow, { kind: 'tool' }>

function partialEditLabel(row: ToolRow): string | undefined {
  const partial = row.partialEdit
  if (!partial) return undefined
  const named = {
    tool: toolLabel(row.name, row.state, t),
    appliedCount: partial.appliedCount,
    remainingCount: partial.remainingCount
  }
  const plural = partial.remainingCount
  if (partial.recovery === 'pending')
    return partial.appliedCount === 1
      ? t('agent.toolPartialEditsPendingOne', named, plural)
      : t('agent.toolPartialEditsPendingMany', named, plural)
  if (partial.recovery === 'ready')
    return partial.appliedCount === 1
      ? t('agent.toolPartialEditsReadyOne', named, plural)
      : t('agent.toolPartialEditsReadyMany', named, plural)
  return partial.appliedCount === 1
    ? t('agent.toolPartialEditsUnavailableOne', named, plural)
    : t('agent.toolPartialEditsUnavailableMany', named, plural)
}

function labelOf(row: ToolRow): string {
  const partialLabel = partialEditLabel(row)
  if (partialLabel !== undefined) return partialLabel
  if (row.runApprovalBlocked) return t('agent.toolRunApprovalBlocked')
  if (isUnconfirmedCanvasWrite(row))
    return t('agent.toolNotConfirmedOnCanvas', {
      tool: toolLabel(row.name, row.state, t)
    })
  if (row.name === 'load_skill' && row.skill) return skillLabel(row, row.skill)
  if (row.download) return downloadLabel(row, row.download)
  if (row.state === 'streaming' || row.ok === true)
    return toolLabel(row.name, row.state, t)
  return settledToolLabel(row)
}

function toolLabelClass(row: Extract<ActivityRow, { kind: 'tool' }>): string {
  return cn(
    labelClass(row.state),
    row.runApprovalBlocked ? 'wrap-break-word' : 'truncate'
  )
}

function titleOf(
  row: Extract<ActivityRow, { kind: 'tool' }>
): string | undefined {
  return row.download || row.partialEdit ? labelOf(row) : undefined
}

function rowSignature(row: ActivityRow): string {
  return row.kind === 'tool'
    ? JSON.stringify([
        'tool',
        row.name,
        row.skill,
        row.download,
        row.downloadBytes,
        row.downloadTotalBytes,
        row.state,
        row.ok,
        row.runApprovalBlocked,
        row.canvasConfirmed,
        row.partialEdit?.appliedCount,
        row.partialEdit?.remainingCount,
        row.partialEdit?.recovery,
        row.count
      ])
    : `think:${row.state}:${row.truncated === true}:${row.text}`
}
</script>

<template>
  <div role="list" data-testid="agent-activity-trace" class="flex flex-col">
    <div
      v-for="(row, index) in rows"
      :key="index"
      v-memo="[rowSignature(row), index === rows.length - 1, live]"
      role="listitem"
      :class="cn('flex gap-2 px-2', live && 'agent-row-enter')"
    >
      <div class="flex w-4 shrink-0 flex-col items-center">
        <i
          aria-hidden="true"
          :class="cn('mt-0.5 text-muted-foreground', glyphOf(row))"
        />
        <span
          v-if="index < rows.length - 1"
          class="mt-1 w-px flex-1 bg-border"
        />
      </div>
      <div class="flex min-w-0 flex-1 items-start gap-2 pb-3">
        <div v-if="row.kind === 'thinking'" class="flex min-w-0 flex-col">
          <span
            :class="
              cn(labelClass(row.state), 'wrap-break-word whitespace-pre-wrap')
            "
            >{{ row.text || t('agent.thinking') }}</span
          >
          <span
            v-if="row.truncated"
            data-testid="agent-thinking-shortened"
            class="text-xs text-muted-foreground italic"
            >{{ t('agent.thinkingShortened') }}</span
          >
        </div>
        <template v-else>
          <span :class="toolLabelClass(row)" :title="titleOf(row)">{{
            labelOf(row)
          }}</span>
          <span
            v-if="row.count > 1"
            class="mt-0.5 shrink-0 text-xs text-muted-foreground"
            >×{{ row.count }}</span
          >
        </template>
      </div>
    </div>
  </div>
</template>
