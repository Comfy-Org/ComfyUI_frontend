import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import {
  afterEach,
  assert,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { focusPromptView } from './focusPromptView'
import { setupInlinePromptEditorDom } from './inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: { content: 'text*', toDOM: () => ['p', 0] },
    text: {},
  },
})

let view: EditorView | undefined

afterEach(() => {
  view?.destroy()
  view?.dom.remove()
  view = undefined
})

function mountEditor(text: string): EditorView {
  const host = document.createElement('div')
  document.body.append(host)
  view = new EditorView(host, {
    state: EditorState.create({
      doc: schema.node('doc', null, [
        schema.node('paragraph', null, [schema.text(text)]),
      ]),
    }),
  })
  return view
}

function domText(editor: EditorView): Text {
  const walker = document.createTreeWalker(editor.dom, NodeFilter.SHOW_TEXT)
  const node = walker.nextNode()
  assert(node instanceof Text)
  return node
}

function rejectCaretRestore(times: 'once' | 'always') {
  const reject = () => {
    throw new DOMException(
      "Failed to execute 'collapse' on 'Selection': The offset 9 is larger than the node's length (8).",
      'IndexSizeError',
    )
  }
  const collapse = vi.spyOn(Selection.prototype, 'collapse')
  if (times === 'once') collapse.mockImplementationOnce(reject)
  else collapse.mockImplementation(reject)
  onTestFinished(() => collapse.mockRestore())
  document.getSelection()?.removeAllRanges()
  return collapse
}

function scheduleDomRead(editor: EditorView): void {
  const tracker: unknown = Reflect.get(editor, 'domObserver')
  assert(typeof tracker === 'object' && tracker !== null)
  const flushSoon: unknown = Reflect.get(tracker, 'flushSoon')
  assert(typeof flushSoon === 'function')
  flushSoon.call(tracker)
}

describe('focusPromptView after a rejected caret restore', () => {
  it('reads a text change the editor has not seen yet', () => {
    const editor = mountEditor('run this')
    rejectCaretRestore('once')

    domText(editor).data = 'run thi'
    expect(focusPromptView(editor)).toBe(true)

    expect(editor.state.doc.textContent).toBe('run thi')
  })

  it('reads a text change whose read was already scheduled (Android Backspace)', () => {
    const editor = mountEditor('run this')
    domText(editor).data = 'run thi'
    scheduleDomRead(editor)
    rejectCaretRestore('once')

    expect(focusPromptView(editor)).toBe(true)

    expect(editor.state.doc.textContent).toBe('run thi')
  })

  it('keeps tracking text changes when the read itself is rejected', async () => {
    const editor = mountEditor('run this')
    const collapse = rejectCaretRestore('always')

    domText(editor).data = 'run thi'
    expect(() => focusPromptView(editor)).not.toThrow()
    collapse.mockRestore()

    domText(editor).data = 'run th'
    await vi.waitFor(() => expect(editor.state.doc.textContent).toBe('run th'))
  })
})
