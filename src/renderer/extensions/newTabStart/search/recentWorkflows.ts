import { computed, onMounted, ref } from 'vue'

import { i18n, t } from '@/i18n'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY

export interface RecentWorkflowRow<W = unknown> {
  key: string
  name: string
  path: string
  editedAt: number
  open: boolean
  unsaved: boolean
  workflow: W
}

export type RecentRow = RecentWorkflowRow<ComfyWorkflow>

export function byLastEdit<T extends { editedAt: number }>(
  rows: readonly T[],
): T[] {
  return [...rows].sort((a, b) => b.editedAt - a.editedAt)
}

export function matchRecentWorkflows<
  T extends { path: string; editedAt: number },
>(rows: readonly T[], query: string, limit: number): T[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return byLastEdit(
    rows.filter((row) => {
      const path = row.path.toLocaleLowerCase()
      return words.every((word) => path.includes(word))
    }),
  ).slice(0, limit)
}

export function workflowFolder(path: string): string | undefined {
  const parts = path.replace(/^workflows\//, '').split('/')
  return parts.length > 1 ? parts.slice(0, -1).join('/') : undefined
}

interface EditedAgoOptions {
  now: number
  justNow: string
  locale?: string
  timeZone?: string
}

export function formatEditedAgo(
  timestamp: number,
  { now, justNow, locale = 'en', timeZone }: EditedAgoOptions,
): string {
  const elapsed = Math.max(0, now - timestamp)
  if (elapsed < MINUTE) return justNow
  if (elapsed >= WEEK) {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      timeZone,
    }).format(timestamp)
  }
  const relative = new Intl.RelativeTimeFormat(locale, {
    style: 'narrow',
    numeric: 'auto',
  })
  if (elapsed < HOUR)
    return relative.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour')
  return relative.format(-Math.floor(elapsed / DAY), 'day')
}

export function recentLabel(row: RecentWorkflowRow): string {
  const edited = () =>
    t('newTabStart.editedAgo', {
      time: formatEditedAgo(row.editedAt, {
        now: Date.now(),
        justNow: t('newTabStart.justNow'),
        locale: i18n.global.locale.value,
      }),
    })
  if (!row.open) return edited()
  if (row.unsaved) return t('newTabStart.openInTab')
  return `${t('newTabStart.openInTab')} · ${edited()}`
}

export function useRecentWorkflows() {
  const workflowStore = useWorkflowStore()

  const loaded = ref(false)
  onMounted(async () => {
    try {
      await workflowStore.loadWorkflows()
    } finally {
      loaded.value = true
    }
  })

  const rows = computed<RecentRow[]>(() => {
    const active = workflowStore.activeWorkflow
    const open = workflowStore.openWorkflows.filter((tab) => tab !== active)
    const openPaths = new Set(open.map((tab) => tab.path))
    const all = [
      ...workflowStore.persistedWorkflows.filter(
        (w) => w.path !== active?.path,
      ),
      ...open.filter((tab) => tab.isTemporary),
    ]
    return byLastEdit(
      all.map((workflow) => ({
        key: workflow.path,
        name: workflow.filename,
        path: workflow.path,
        editedAt: workflow.lastModified,
        open: openPaths.has(workflow.path),
        unsaved: workflow.isTemporary,
        workflow,
      })),
    )
  })

  return { rows, loaded }
}
