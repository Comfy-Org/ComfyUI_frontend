import { reportError } from '@comfyorg/telemetry/reportError'
import type { EditorView } from '@tiptap/pm/view'

/**
 * Focuses the prompt editor without letting a rejected caret restore escape.
 *
 * Android keyboards can change the editor text before ProseMirror reads it.
 * `EditorView.focus()` then places the caret one past the end of a text node
 * and the browser throws `IndexSizeError`, which aborted the Send click that
 * asked for focus. ProseMirror re-reads the pending text change on its own,
 * so keeping DOM focus on the editor is enough; the failure is reported as a
 * warning so its rate stays visible.
 */
export function focusPromptView(view: EditorView): void {
  try {
    view.focus()
  } catch (error) {
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_prompt_editor_focus_failed',
      level: 'warning',
      fingerprint: [
        'agent-prompt-editor-focus',
        error instanceof Error ? error.name : 'unknown',
      ],
    })
    if (view.dom.ownerDocument.activeElement !== view.dom)
      view.dom.focus({ preventScroll: true })
  }
}
