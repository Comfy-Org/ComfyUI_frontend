import ExtensionSlot from '@/components/common/ExtensionSlot.vue'
import { callListener } from '@/platform/nodeApi/shared/listeners'
import type {
  DialogDef,
  DialogHandle,
  GraphOverlayKeyEvent
} from '@/platform/nodeApi/v4/types'
import {
  isCallback,
  isName,
  isText,
  packObject
} from '@/platform/nodeApi/v4/utilities/packArguments'
import { useDialogStore } from '@/stores/dialogStore'

import { mountedContent } from './mountedContent'
import { keyEventOf } from './overlayInput'

const DIALOG_FIELDS = {
  key: true,
  title: true,
  render: true,
  destroy: true,
  onKeyDown: true
} satisfies Record<keyof DialogDef, true>

export function showDialog(definition: unknown): DialogHandle {
  const member = 'ui.showDialog'
  const fields = packObject(member, 'a dialog', definition, DIALOG_FIELDS)
  const key = fields.required('key', isName, 'a non-empty string')
  const title = fields.optional('title', isText, 'a string')
  const render = fields.required('render', isCallback, 'a function')
  const destroy = fields.optional('destroy', isCallback, 'a function')
  const onKeyDown = fields.optional('onKeyDown', isCallback, 'a function')
  let stopKeys: (() => void) | undefined
  const content = mountedContent(
    member,
    (container) => {
      if (onKeyDown) stopKeys = routeDialogKeys(container, member, onKeyDown)
      return render(container)
    },
    () => {
      stopKeys?.()
      stopKeys = undefined
      return destroy?.()
    }
  )
  const store = useDialogStore()
  const dialog = store.showExtensionDialog({
    key,
    title,
    component: ExtensionSlot,
    props: { extension: { id: key, type: 'custom', ...content } }
  })
  return Object.freeze({
    close() {
      if (dialog && store.dialogStack.includes(dialog)) {
        store.closeDialog({ key: dialog.key })
      }
    }
  })
}

function routeDialogKeys(
  container: HTMLElement,
  member: string,
  onKeyDown: (event: GraphOverlayKeyEvent) => unknown
): () => void {
  const { ownerDocument } = container
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || !(event.target instanceof Node)) return
    const dialog = container.closest('[role="dialog"]') ?? container
    if (!dialog.contains(event.target)) return
    callListener(member, () => onKeyDown(keyEventOf(event)))
  }
  ownerDocument.addEventListener('keydown', key)
  return () => ownerDocument.removeEventListener('keydown', key)
}
