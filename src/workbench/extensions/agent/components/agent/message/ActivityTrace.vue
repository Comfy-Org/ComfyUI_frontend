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
  toolLabel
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
    const percent = Math.min(100, Math.floor((received / total) * 100))
    if (percent >= 1)
      return t('agent.toolDownloadingModelPercent', { file, percent })
  }
  if (received === 0) return t('agent.toolDownloadingModel', { file })
  return t('agent.toolDownloadingModelBytes', {
    file,
    size: formatSize(received)
  })
}

function labelOf(row: Extract<ActivityRow, { kind: 'tool' }>): string {
  if (isUnconfirmedCanvasWrite(row))
    return t('agent.toolNotConfirmedOnCanvas', {
      tool: toolLabel(row.name, row.state, t)
    })
  if (row.name === 'load_skill' && row.skill) {
    const label =
      row.state === 'streaming'
        ? 'agent.toolLoadingSkill'
        : row.ok === false
          ? 'agent.toolFailedSkill'
          : 'agent.toolLoadedSkill'
    return t(label, { skill: row.skill })
  }
  if (row.download) {
    if (row.state === 'streaming')
      return downloadProgressLabel(row, row.download)
    const label =
      row.ok === false
        ? 'agent.toolFailedDownload'
        : 'agent.toolDownloadedModel'
    return t(label, { file: row.download })
  }
  return toolLabel(row.name, row.state, t)
}

function titleOf(
  row: Extract<ActivityRow, { kind: 'tool' }>
): string | undefined {
  return row.download ? labelOf(row) : undefined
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
        row.canvasConfirmed,
        row.count
      ])
    : `think:${row.state}:${row.text}`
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
        <span
          :class="
            cn('mt-0.5 size-4 shrink-0 text-muted-foreground', glyphOf(row))
          "
        />
        <span
          v-if="index < rows.length - 1"
          class="mt-1 w-px flex-1 bg-border"
        />
      </div>
      <div class="flex min-w-0 flex-1 items-start gap-2 pb-3">
        <span
          v-if="row.kind === 'thinking'"
          :class="
            cn(labelClass(row.state), 'wrap-break-word whitespace-pre-wrap')
          "
          >{{ row.text || t('agent.thinking') }}</span
        >
        <template v-else>
          <span
            :class="cn(labelClass(row.state), 'truncate')"
            :title="titleOf(row)"
            >{{ labelOf(row) }}</span
          >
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
