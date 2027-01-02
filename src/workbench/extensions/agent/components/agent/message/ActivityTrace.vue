<script setup lang="ts">
import { formatSize } from '@comfyorg/shared-frontend-utils/formatUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ActivityRow } from '@/workbench/extensions/agent/services/agent/agentActivityRows'
import { foldActivity } from '@/workbench/extensions/agent/services/agent/agentActivityRows'
import type {
  ActivityPart,
  PartState,
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { isUnconfirmedCanvasWrite } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import {
  toolGlyph,
  toolLabel,
  toolUsesOutcomeCopy,
} from '@/workbench/extensions/agent/services/agent/agentToolGlyph'

import ToolRowMeta from './ToolRowMeta.vue'

const { parts, live = false } = defineProps<{
  parts: readonly ActivityPart[]
  /** The turn is still running, so a newly mounted row is a real arrival. */
  live?: boolean
}>()

const { t } = useI18n()

const rows = computed(() => foldActivity(parts))

// Vue escapes these labels, so i18n must not escape the names in them as well.
const PLAIN_TEXT = { escapeParameter: false }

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
  skill: string,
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
  file: string,
): string {
  const received = row.downloadBytes
  if (received === undefined)
    return t('agent.toolDownloadingModel', { file }, PLAIN_TEXT)
  const total = row.downloadTotalBytes
  if (total !== undefined) {
    const percent = Math.min(
      100,
      Number((BigInt(received) * 100n) / BigInt(total)),
    )
    if (percent >= 1)
      return t(
        'agent.toolDownloadingModelPercent',
        { file, percent },
        PLAIN_TEXT,
      )
  }
  if (received === 0)
    return t('agent.toolDownloadingModel', { file }, PLAIN_TEXT)
  return t(
    'agent.toolDownloadingModelBytes',
    {
      file,
      size: formatSize(received),
    },
    PLAIN_TEXT,
  )
}

function downloadLabel(
  row: Extract<ActivityRow, { kind: 'tool' }>,
  file: string,
): string {
  const activeLabel = t('agent.toolDownloadingModel', { file }, PLAIN_TEXT)
  if (row.state === 'streaming') return downloadProgressLabel(row, file)
  if (row.ok === true)
    return t('agent.toolDownloadedModel', { file }, PLAIN_TEXT)
  if (row.ok === false)
    return t('agent.toolFailedDownload', { file }, PLAIN_TEXT)
  return t('agent.toolOutcomeUnknown', { tool: activeLabel }, PLAIN_TEXT)
}

function commandLabel(
  row: Extract<ActivityRow, { kind: 'tool' }>,
  command: string,
): string {
  const activeLabel = t('agent.toolRunningCommand', { command }, PLAIN_TEXT)
  if (row.state === 'streaming') return activeLabel
  if (row.ok === true) return t('agent.toolRanCommand', { command }, PLAIN_TEXT)
  if (row.ok === false)
    return t('agent.toolFailed', { tool: command }, PLAIN_TEXT)
  return t('agent.toolOutcomeUnknown', { tool: activeLabel }, PLAIN_TEXT)
}

function settledToolLabel(row: Extract<ActivityRow, { kind: 'tool' }>): string {
  if (!toolUsesOutcomeCopy(row.name)) return toolLabel(row.name, row.state, t)
  const activeLabel = toolLabel(row.name, 'streaming', t)
  return t(row.ok === false ? 'agent.toolFailed' : 'agent.toolOutcomeUnknown', {
    tool: activeLabel,
  })
}

function labelOf(row: Extract<ActivityRow, { kind: 'tool' }>): string {
  if (row.partialEdits) return t('agent.toolPartialScript')
  if (row.runApprovalBlocked) return t('agent.toolRunApprovalBlocked')
  if (isUnconfirmedCanvasWrite(row))
    return t('agent.toolNotConfirmedOnCanvas', {
      tool: toolLabel(row.name, row.state, t),
    })
  if (row.name === 'load_skill' && row.skill) return skillLabel(row, row.skill)
  if (row.download) return downloadLabel(row, row.download)
  if (row.command) return commandLabel(row, row.command)
  if (row.state === 'streaming' || row.ok === true)
    return toolLabel(row.name, row.state, t)
  return settledToolLabel(row)
}

function toolLabelClass(row: Extract<ActivityRow, { kind: 'tool' }>): string {
  return cn(
    labelClass(row.state),
    row.runApprovalBlocked || row.partialEdits ? 'wrap-break-word' : 'truncate',
  )
}

/**
 * Shown as visible text under the label, so keyboard, touch and screen-reader
 * users get it without hovering. A grouped row can include calls for which
 * history has no verdict, so only a single confirmed call qualifies.
 */
function isCanvasConfirmed(row: Extract<ActivityRow, { kind: 'tool' }>) {
  return (
    row.count === 1 &&
    row.state === 'done' &&
    row.ok === true &&
    row.canvasConfirmed === true
  )
}

function fullLabelTitle(row: Extract<ActivityRow, { kind: 'tool' }>) {
  return row.download || row.command ? labelOf(row) : undefined
}

/** A finished turn can keep a call nobody saw end; its clock must not run on. */
function liveSince(row: Extract<ActivityRow, { kind: 'tool' }>) {
  return live ? row.runningSinceMs : undefined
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
        row.command,
        row.state,
        row.ok,
        row.partialEdits,
        row.runApprovalBlocked,
        row.canvasConfirmed,
        row.runningSinceMs,
        row.count,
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
      :class="
        cn(
          'group/trace flex gap-2 px-2',
          live && 'ease-out fade-in motion-safe:animate-in',
        )
      "
    >
      <div class="flex w-4 shrink-0 flex-col items-center">
        <i
          aria-hidden="true"
          :class="cn('mt-0.5 text-muted-foreground', glyphOf(row))"
        />
        <span class="mt-1 w-px flex-1 bg-border group-last/trace:hidden" />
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
          <div class="flex min-w-0 flex-col">
            <span :class="toolLabelClass(row)" :title="fullLabelTitle(row)">{{
              labelOf(row)
            }}</span>
            <span
              v-if="isCanvasConfirmed(row)"
              class="text-xs text-muted-foreground"
              >{{ t('agent.canvasConfirmed') }}</span
            >
          </div>
          <ToolRowMeta :count="row.count" :running-since-ms="liveSince(row)" />
        </template>
      </div>
    </div>
  </div>
</template>
