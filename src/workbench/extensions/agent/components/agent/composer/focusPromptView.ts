import { reportError } from '@comfyorg/telemetry/reportError'
import type { EditorView } from '@tiptap/pm/view'

/**
 * ProseMirror's DOM change tracker. It is not part of the published types,
 * but `EditorView.focus()` pauses it and only resumes it on success.
 */
interface DomChangeTracker {
  forceFlush(): void
  flush(): void
  start(): void
}

function domChangeTracker(view: EditorView): DomChangeTracker | undefined {
  const tracker: unknown = Reflect.get(view, 'domObserver')
  if (
    typeof tracker === 'object' &&
    tracker !== null &&
    typeof Reflect.get(tracker, 'forceFlush') === 'function' &&
    typeof Reflect.get(tracker, 'flush') === 'function' &&
    typeof Reflect.get(tracker, 'start') === 'function'
  )
    return tracker as DomChangeTracker
  return undefined
}

function isCaretOutOfRange(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'IndexSizeError'
}

function focusAfterRejectedCaret(view: EditorView): boolean {
  const tracker = domChangeTracker(view)
  if (!tracker) return false
  try {
    // A read ProseMirror already scheduled (Android Backspace) blocks
    // flush(), so run it now; flush() then reads anything still queued.
    tracker.forceFlush()
    tracker.flush()
    view.focus()
    return true
  } catch {
    tracker.start()
    return false
  }
}

/**
 * Focuses the prompt editor and reports, instead of throwing, when the
 * browser rejects the caret restore.
 *
 * Android keyboards can change the editor text before ProseMirror reads it.
 * `EditorView.focus()` then places the caret past the end of a text node, the
 * browser throws `IndexSizeError`, and ProseMirror's DOM change tracking stays
 * paused. That aborted the Send click that asked for focus. Here the pending
 * DOM change is read into the editor state first, so a caller that submits
 * next sends the text on screen, and tracking is resumed either way.
 */
export function focusPromptView(view: EditorView): boolean {
  try {
    view.focus()
    return true
  } catch (error) {
    const caretOutOfRange = isCaretOutOfRange(error)
    const recovered = caretOutOfRange && focusAfterRejectedCaret(view)
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_prompt_editor_focus_failed',
      level: caretOutOfRange ? 'warning' : 'error',
      tags: { recovered },
      ...(caretOutOfRange && {
        fingerprint: ['agent-prompt-editor-focus', 'IndexSizeError'],
      }),
    })
    if (view.dom.ownerDocument.activeElement !== view.dom)
      view.dom.focus({ preventScroll: true })
    return recovered
  }
}
