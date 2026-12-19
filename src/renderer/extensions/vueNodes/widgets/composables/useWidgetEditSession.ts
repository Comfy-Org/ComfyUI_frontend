import { onBeforeUnmount } from 'vue'

import type { CommitWidgetEdit } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'

/** One editor's hold on a widget's text edit, committed if it unmounts mid-edit. */
export function useWidgetEditSession(begin: () => CommitWidgetEdit) {
  let commit: CommitWidgetEdit | undefined

  function start() {
    commit ??= begin()
  }

  function end() {
    commit?.()
    commit = undefined
  }

  function commitAndContinue(event?: KeyboardEvent) {
    if (event?.isComposing || event?.keyCode === 229) return
    commit?.({ keepEditing: true })
  }

  onBeforeUnmount(end)

  return { start, end, commitAndContinue }
}
