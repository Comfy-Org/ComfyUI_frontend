<script setup lang="ts">
import type { Node } from '@tiptap/pm/model'
import { DOMParser, Fragment, Slice } from '@tiptap/pm/model'
import { baseKeymap } from '@tiptap/pm/commands'
import { closeHistory, history, redo, undo } from '@tiptap/pm/history'
import { keymap } from '@tiptap/pm/keymap'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view'
import {
  getCurrentInstance,
  h,
  onBeforeUnmount,
  onMounted,
  render,
  useTemplateRef,
  watch
} from 'vue'
import { default as DOMPurify } from 'dompurify'
import { useI18n } from 'vue-i18n'

import { isCloud } from '@/platform/distribution/types'
import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'

import type {
  ComposerCaretRequest,
  ComposerPrompt
} from '@/workbench/extensions/agent/types/composerPrompt'
import {
  composerReferenceKey,
  composerReferenceName
} from '@/workbench/extensions/agent/types/composerPrompt'
import { sameComposerReferenceOrder } from '@/workbench/extensions/agent/utils/composerPrompt'
import {
  assetReferenceText,
  nodeReferenceText
} from '@/workbench/extensions/agent/utils/agentMessageText'
import { selectedNodeKey } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import type { PromptEditor } from '@/workbench/extensions/agent/types/promptEditor'
import type { WorkflowReferenceMetadata } from '@/workbench/extensions/agent/types/workflowReference'
import type { SkillReferenceMetadata } from '@/workbench/extensions/agent/types/skillReference'
import InlineAssetReference from './InlineAssetReference.vue'
import InlineErrorReference from './InlineErrorReference.vue'
import {
  inlineReferenceChipClass,
  inlineReferenceRemoveAnchorClass,
  inlineReferenceRemoveBadgeClass,
  inlineReferenceRemoveButtonClass
} from './inlineReferenceChipStyles'
import ComposerSkillReference from './ComposerSkillReference.vue'
import {
  inlinePromptSchema,
  pastedSkillCommand,
  promptDocument,
  promptDocumentPosition,
  promptInsertionPosition,
  promptInsertionPoint,
  promptNodeReference,
  promptDraft,
  promptTextOffset
} from './inlinePrompt'

defineOptions({ inheritAttrs: false })
const {
  label,
  expanded = false,
  referenceMenuId,
  activeDescendant,
  historyEpoch = 0,
  editableWorkflowId,
  skillScope = '',
  searchHint,
  caretRequest = null
} = defineProps<{
  label: string
  expanded?: boolean
  referenceMenuId?: string
  activeDescendant?: string
  historyEpoch?: number
  editableWorkflowId?: string
  skillScope?: string
  searchHint?: string
  caretRequest?: ComposerCaretRequest | null
}>()
const model = defineModel<ComposerPrompt>({
  default: () => ({ text: '', references: [] })
})
const emit = defineEmits<{
  input: []
  caretRequestHandled: []
  resolveSkillMetadata: [prompt: ComposerPrompt]
  selectionChange: []
  keydown: [event: KeyboardEvent]
  keyup: [event: KeyboardEvent]
  click: []
  blur: [event: FocusEvent]
  attachFiles: [files: File[]]
  openReferenceWorkflow: [id: string, name: string]
  removeWorkflowReference: [id: string]
  removeNodeReference: [id: string]
  highlightAssets: [ids: string[]]
}>()
const { t } = useI18n()
const skillPacks = useSkillPacksStore()
const builtinSkills = useBuiltinSkillsStore()
const appContext = getCurrentInstance()?.appContext
const host = useTemplateRef<HTMLDivElement>('host')
let view: EditorView | undefined
const activeAssetReferences = new Map<HTMLElement, string>()
const insertions = new Set<{ from: number; to: number }>()
const plugins = [
  history(),
  keymap({
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-y': redo,
    ArrowRight: (state, dispatch) => {
      if (state.selection.empty) return false
      dispatch?.(
        state.tr.setSelection(
          TextSelection.create(state.doc, state.selection.to)
        )
      )
      return true
    },
    ArrowLeft: (state, dispatch) => {
      if (state.selection.empty) return false
      dispatch?.(
        state.tr.setSelection(
          TextSelection.create(state.doc, state.selection.from)
        )
      )
      return true
    },
    'Shift-Enter': (state, dispatch) => {
      dispatch?.(state.tr.insertText('\n').scrollIntoView())
      return true
    }
  }),
  keymap(baseKeymap)
]

function createState(): EditorState {
  return EditorState.create({
    doc: promptDocument(model.value),
    plugins
  })
}

function deleteReference(state: EditorState, position: number, node: Node) {
  const end = position + node.nodeSize
  const padding = state.doc.nodeAt(end)?.text?.startsWith(' ') ? 1 : 0
  return state.tr.delete(position, end + padding)
}

function referenceClipboardText(node: Node): string {
  const reference = promptNodeReference(node, 0)
  if (!reference) return ''
  const name = composerReferenceName(reference)
  if (reference.kind === 'skill') return `/${name}`
  if (reference.kind === 'workflow') return `@[Workflow: ${name}]`
  if (reference.kind === 'error') return ''
  return reference.kind === 'node'
    ? nodeReferenceText(name)
    : assetReferenceText(name)
}

function findLocalCatalogSkill(
  name: string
): SkillReferenceMetadata | undefined {
  if (builtinSkills.catalogConfirmed) {
    const builtin = builtinSkills.visibleSkills.find(
      (item) => item.name === name
    )
    if (builtin) return builtin
  }
  const builtinSettled =
    !builtinSkills.routesAvailable ||
    builtinSkills.catalogConfirmed ||
    builtinSkills.loadFailed
  if (!builtinSettled || !skillPacks.catalogConfirmed) return undefined
  return builtinSkills.visibleUserPacks.find((item) => item.name === name)
}

function findCloudCatalogSkill(
  name: string
): SkillReferenceMetadata | undefined {
  if (!skillPacks.catalogConfirmed) return undefined
  const pack = builtinSkills.visibleUserPacks.find((item) => item.name === name)
  if (pack) return pack
  if (!builtinSkills.catalogConfirmed) return undefined
  return builtinSkills.visibleSkills.find((item) => item.name === name)
}

function findCatalogSkill(name: string): SkillReferenceMetadata | undefined {
  return isCloud ? findCloudCatalogSkill(name) : findLocalCatalogSkill(name)
}

function resolvePastedSkillDescription(): void {
  if (!view || !skillPacks.enabled) return
  const transaction = view.state.tr
  view.state.doc.forEach((node, position) => {
    if (!node.attrs.resolvePastedName || node.attrs.scope !== skillPacks.scope)
      return
    const skill = findCatalogSkill(node.attrs.name)
    if (skill) {
      transaction.setNodeMarkup(position, undefined, {
        ...node.attrs,
        description: skill.description,
        resolvePastedName: false
      })
    }
  })
  if (transaction.docChanged)
    view.dispatch(
      transaction
        .setMeta('addToHistory', false)
        .setMeta('resolveSkillMetadata', true)
    )
}

function insertPastedContent(
  editor: EditorView,
  clipboard: DataTransfer,
  slice: Slice,
  text: string
): void {
  const { state } = editor
  const hasReferences = slice.content.content.some(
    (node) =>
      node.type === inlinePromptSchema.nodes.workflow ||
      node.type === inlinePromptSchema.nodes.skill
  )
  let hasSkill = false
  state.doc.forEach((node, position) => {
    if (
      node.type === inlinePromptSchema.nodes.skill &&
      (position < state.selection.from || position >= state.selection.to)
    )
      hasSkill = true
  })
  if (!hasReferences) {
    const leading = pastedSkillCommand(state.doc, state.selection.from, text)
    if (leading && !hasSkill && skillPacks.enabled) {
      const { name, suffix } = leading
      const skill = findCatalogSkill(name)
      if (!skill) void builtinSkills.ensureSkills()
      const description = skill?.description ?? ''
      const node = inlinePromptSchema.nodes.skill.create({
        name,
        description,
        scope: skillScope,
        resolvePastedName: !skill
      })
      const content = [node]
      if (suffix) content.push(inlinePromptSchema.text(suffix))
      editor.dispatch(
        closeHistory(state.tr)
          .replaceSelection(new Slice(Fragment.from(content), 0, 0))
          .setMeta('paste', true)
          .setMeta('uiEvent', 'paste')
          .scrollIntoView()
      )
    } else
      editor.dispatch(
        closeHistory(state.tr)
          .insertText(text)
          .setMeta('paste', true)
          .setMeta('uiEvent', 'paste')
          .scrollIntoView()
      )
    editor.dispatch(closeHistory(editor.state.tr))
    return
  }
  const usedIds = new Set([editableWorkflowId])
  state.doc.forEach((node, position) => {
    if (
      node.type === inlinePromptSchema.nodes.workflow &&
      (position < state.selection.from || position >= state.selection.to)
    )
      usedIds.add(node.attrs.id)
  })
  // The default clipboard parser collapses whitespace in inline slices.
  const pasted = DOMParser.fromSchema(inlinePromptSchema).parseSlice(
    DOMPurify.sanitize(clipboard.getData('text/html'), {
      RETURN_DOM_FRAGMENT: true
    }),
    { preserveWhitespace: 'full' }
  )
  const content = pasted.content.content.map((node) => {
    if (node.type === inlinePromptSchema.nodes.skill) {
      if (hasSkill || !skillPacks.enabled)
        return inlinePromptSchema.text(referenceClipboardText(node))
      hasSkill = true
      return inlinePromptSchema.nodes.skill.create({
        name: node.attrs.name,
        description: node.attrs.description,
        scope: skillScope
      })
    }
    if (node.type !== inlinePromptSchema.nodes.workflow) return node
    if (usedIds.has(node.attrs.id))
      return inlinePromptSchema.text(referenceClipboardText(node))
    usedIds.add(node.attrs.id)
    return node
  })
  editor.dispatch(
    closeHistory(state.tr)
      .replaceSelection(new Slice(Fragment.from(content), 0, 0))
      .setMeta('paste', true)
      .setMeta('uiEvent', 'paste')
      .scrollIntoView()
  )
  editor.dispatch(closeHistory(editor.state.tr))
}

function searchHintDom(): HTMLElement {
  const hint = document.createElement('span')
  hint.className = 'pointer-events-none text-muted-foreground select-none'
  hint.setAttribute('aria-hidden', 'true')
  hint.textContent = searchHint ?? ''
  return hint
}

function assetReferenceView(
  node: Node,
  editor: EditorView,
  getPos: () => number | undefined
) {
  const dom = document.createElement('span')
  const reference = promptNodeReference(node, 0)
  if (reference?.kind !== 'asset') return { dom }
  dom.contentEditable = 'false'
  dom.className =
    'inline-flex rounded-sm align-top ring-offset-background [&.ProseMirror-selectednode]:ring-2 [&.ProseMirror-selectednode]:ring-foreground [&.ProseMirror-selectednode]:ring-offset-1'
  const vnode = h(InlineAssetReference, {
    name: reference.attachment.name,
    previewUrl: reference.attachment.previewUrl,
    mediaKind: reference.attachment.mediaKind,
    removeLabel: t('agent.removeAssetReference', {
      name: reference.attachment.name
    }),
    onHighlight: (active: boolean) => {
      if (active) activeAssetReferences.set(dom, reference.attachment.id)
      else if (!activeAssetReferences.delete(dom)) return
      emit('highlightAssets', [...new Set(activeAssetReferences.values())])
    },
    onRemove: () => {
      const position = getPos()
      if (position === undefined) return
      editor.dispatch(deleteReference(editor.state, position, node))
      editor.focus()
    }
  })
  vnode.appContext = appContext ?? null
  render(vnode, dom)
  return {
    dom,
    stopEvent: () => true,
    ignoreMutation: () => true,
    destroy: () => render(null, dom)
  }
}

function errorReferenceView(
  node: Node,
  editor: EditorView,
  getPos: () => number | undefined
) {
  const dom = document.createElement('span')
  const reference = promptNodeReference(node, 0)
  if (reference?.kind !== 'error') return { dom }
  dom.contentEditable = 'false'
  dom.className =
    'inline-flex rounded-sm align-top ring-offset-base-background [&.ProseMirror-selectednode]:ring-2 [&.ProseMirror-selectednode]:ring-base-foreground [&.ProseMirror-selectednode]:ring-offset-1'
  const vnode = h(InlineErrorReference, {
    context: reference.context,
    removeLabel: t('agent.errorContext.remove'),
    countLabel: t(
      'agent.errorContext.problemCount',
      { count: reference.context.count },
      reference.context.count
    ),
    onRemove: () => {
      const position = getPos()
      if (position === undefined) return
      editor.dispatch(deleteReference(editor.state, position, node))
      editor.focus()
    }
  })
  vnode.appContext = appContext ?? null
  render(vnode, dom)
  return {
    dom,
    stopEvent: () => true,
    ignoreMutation: () => true,
    destroy: () => render(null, dom)
  }
}

function nodeReferenceView(
  node: Node,
  editor: EditorView,
  getPos: () => number | undefined
) {
  const dom = document.createElement('span')
  const reference = promptNodeReference(node, 0)
  if (reference?.kind !== 'node') return { dom }
  dom.contentEditable = 'false'
  dom.dataset.testid = `${reference.kind}-reference-chip`
  dom.className = inlineReferenceChipClass
  dom.tabIndex = 0
  const icon = document.createElement('i')
  icon.className = 'icon-[comfy--node] size-3'
  icon.setAttribute('aria-hidden', 'true')
  const label = document.createElement('span')
  label.className = 'min-w-0 max-w-56 truncate'
  label.textContent = reference.node.title
  dom.append(icon, label)
  const id = document.createElement('span')
  id.className = 'shrink-0 text-muted-foreground'
  id.textContent = ` #${reference.node.id}`
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.setAttribute(
    'aria-label',
    t('agent.removeNodeLabel', { node: composerReferenceName(reference) })
  )
  const removeAnchor = document.createElement('span')
  removeAnchor.className = inlineReferenceRemoveAnchorClass
  remove.className = inlineReferenceRemoveButtonClass
  const badge = document.createElement('span')
  badge.className = inlineReferenceRemoveBadgeClass
  const cross = document.createElement('i')
  cross.className = 'icon-[lucide--x] size-2'
  cross.setAttribute('aria-hidden', 'true')
  badge.append(cross)
  remove.append(badge)
  remove.onclick = () => {
    const position = getPos()
    if (position === undefined) return
    editor.dispatch(deleteReference(editor.state, position, node))
    editor.focus()
  }
  removeAnchor.append(remove)
  dom.append(id, removeAnchor)
  return { dom, stopEvent: () => true, ignoreMutation: () => true }
}

function requestedCaret(doc: Node): number | undefined {
  if (!caretRequest) return
  if (caretRequest === 'end') return doc.content.size
  return promptInsertionPosition(doc, caretRequest)
}

function focusRequestedCaret(): void {
  if (!view) return
  const caret = requestedCaret(view.state.doc)
  if (caret === undefined) return
  view.dispatch(
    view.state.tr
      .setSelection(TextSelection.create(view.state.doc, caret))
      .scrollIntoView()
  )
  view.focus()
  emit('caretRequestHandled')
}

onMounted(() => {
  if (!host.value) return
  view = new EditorView(host.value, {
    state: createState(),
    attributes: () => ({
      role: 'textbox',
      'aria-label': label,
      'aria-multiline': 'true',
      ...(referenceMenuId ? { 'aria-haspopup': 'menu' } : {}),
      ...(expanded && referenceMenuId
        ? { 'aria-controls': referenceMenuId }
        : {}),
      ...(activeDescendant
        ? { 'aria-activedescendant': activeDescendant }
        : {}),
      class:
        'text-foreground w-full flex-1 cursor-text p-3 font-inter text-[14px]/5 font-normal wrap-anywhere whitespace-pre-wrap outline-none'
    }),
    decorations(state) {
      if (state.selection.empty) {
        if (!searchHint) return null
        return DecorationSet.create(state.doc, [
          Decoration.widget(state.selection.from, () => searchHintDom(), {
            side: 1,
            key: `search-hint:${searchHint}`
          })
        ])
      }
      const decorations: Decoration[] = []
      state.doc.nodesBetween(
        state.selection.from,
        state.selection.to,
        (node, position) => {
          if (node.type === inlinePromptSchema.nodes.workflow)
            decorations.push(
              Decoration.node(position, position + node.nodeSize, {
                'data-selected': 'true'
              })
            )
        }
      )
      return DecorationSet.create(state.doc, decorations)
    },
    dispatchTransaction(transaction) {
      if (!view) return
      const previousReferences = promptDraft(view.state.doc).references
      const nextReferences = promptDraft(transaction.doc).references
      if (
        !transaction.getMeta('resolveSkillMetadata') &&
        (previousReferences.length !== nextReferences.length ||
          previousReferences.some(
            (reference, index) =>
              composerReferenceKey(reference) !==
              composerReferenceKey(nextReferences[index])
          ))
      )
        closeHistory(transaction)
      for (const insertion of insertions) {
        const collapsed = insertion.from === insertion.to
        insertion.from = transaction.mapping.map(insertion.from, 1)
        insertion.to = Math.max(
          insertion.from,
          transaction.mapping.map(insertion.to, collapsed ? 1 : -1)
        )
      }
      view.updateState(view.state.apply(transaction))
      if (transaction.docChanged && !transaction.getMeta('syncExternalModel')) {
        const draft = promptDraft(view.state.doc)
        if (transaction.getMeta('resolveSkillMetadata'))
          emit('resolveSkillMetadata', draft)
        else model.value = draft
        for (const previous of previousReferences) {
          if (
            draft.references.some(
              (reference) =>
                composerReferenceKey(reference) ===
                composerReferenceKey(previous)
            )
          )
            continue
          if (previous.kind === 'workflow')
            emit('removeWorkflowReference', previous.id)
          if (previous.kind === 'node')
            emit('removeNodeReference', selectedNodeKey(previous.node))
        }
        if (!transaction.getMeta('resolveSkillMetadata')) emit('input')
      }
      if (transaction.selectionSet || transaction.docChanged)
        emit('selectionChange')
      resolvePastedSkillDescription()
    },
    handleKeyDown(editor, event) {
      emit('keydown', event)
      if (
        !event.defaultPrevented &&
        !event.isComposing &&
        editor.state.selection.empty
      ) {
        const { $from, from } = editor.state.selection
        const adjacent =
          event.key === 'Backspace'
            ? $from.nodeBefore
            : event.key === 'Delete'
              ? $from.nodeAfter
              : null
        if (adjacent?.isAtom && !adjacent.isText) {
          const start =
            event.key === 'Backspace' ? from - adjacent.nodeSize : from
          editor.dispatch(
            deleteReference(editor.state, start, adjacent).scrollIntoView()
          )
          event.preventDefault()
        }
      }
      return event.defaultPrevented
    },
    handleDOMEvents: {
      dragenter: () => true,
      dragover: () => true,
      drop: () => true,
      keyup: (_view, event) => {
        emit('keyup', event)
        return false
      },
      click: () => {
        emit('click')
        return false
      },
      blur: (_view, event) => {
        emit('blur', event)
        return false
      }
    },
    transformPastedHTML: (html) => DOMPurify.sanitize(html),
    handlePaste(editor, event, slice) {
      const clipboard = event.clipboardData
      if (!clipboard) return false
      const files = Array.from(clipboard.files)
      const text = clipboard.getData('text/plain')
      const attachmentsOnly = clipboard.files.length > 0 && text === ''
      if (!attachmentsOnly) insertPastedContent(editor, clipboard, slice, text)
      if (files.length > 0) emit('attachFiles', files)
      return true
    },
    clipboardTextSerializer: (slice) =>
      slice.content.textBetween(0, slice.content.size, '', (node) =>
        referenceClipboardText(node)
      ),
    nodeViews: {
      skill(node) {
        const dom = document.createElement('span')
        const reference = promptNodeReference(node, 0)
        if (reference?.kind !== 'skill') return { dom }
        dom.contentEditable = 'false'
        dom.className =
          'rounded-sm [&.ProseMirror-selectednode]:ring-2 [&.ProseMirror-selectednode]:ring-foreground'
        const vnode = h(ComposerSkillReference, { skill: reference })
        vnode.appContext = appContext ?? null
        render(vnode, dom)
        return {
          dom,
          stopEvent: () => true,
          ignoreMutation: () => true,
          destroy: () => render(null, dom)
        }
      },
      node: (node, editor, getPos) => nodeReferenceView(node, editor, getPos),
      asset: assetReferenceView,
      error: errorReferenceView,
      workflow(node, editor, getPos) {
        const id: unknown = node.attrs.id
        const name: unknown = node.attrs.name
        const dom = document.createElement('span')
        if (typeof id !== 'string' || typeof name !== 'string') return { dom }
        dom.contentEditable = 'false'
        dom.dataset.testid = 'workflow-reference-chip'
        dom.className = inlineReferenceChipClass
        const open = document.createElement('button')
        open.type = 'button'
        open.tabIndex = 0
        const unavailable = node.attrs.unavailable === true
        open.setAttribute(
          'aria-label',
          t(
            unavailable
              ? 'agent.unavailableWorkflowReference'
              : 'agent.openWorkflowTab',
            { name }
          )
        )
        if (unavailable) {
          const reason = t('agent.workflowReferenceUnavailableReason')
          open.setAttribute('aria-disabled', 'true')
          open.setAttribute('aria-description', reason)
          open.title = reason
        }
        open.className =
          'flex min-w-0 cursor-pointer items-center border-none bg-transparent p-0 text-inherit outline-none aria-disabled:cursor-not-allowed'
        const icon = document.createElement('i')
        icon.className = 'icon-[comfy--workflow] mr-1 size-3'
        icon.setAttribute('aria-hidden', 'true')
        const title = document.createElement('span')
        title.className = 'min-w-0 max-w-56 truncate'
        title.textContent = name
        open.append(icon, title)
        open.onclick = () => {
          if (!unavailable) emit('openReferenceWorkflow', id, name)
        }
        const removeAnchor = document.createElement('span')
        removeAnchor.className = inlineReferenceRemoveAnchorClass
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.setAttribute(
          'aria-label',
          t('agent.removeWorkflowReference', { name })
        )
        remove.className = inlineReferenceRemoveButtonClass
        const badge = document.createElement('span')
        badge.className = inlineReferenceRemoveBadgeClass
        const cross = document.createElement('i')
        cross.className = 'icon-[lucide--x] size-2'
        cross.setAttribute('aria-hidden', 'true')
        badge.append(cross)
        remove.append(badge)
        remove.onclick = () => {
          const position = getPos()
          if (position === undefined) return
          editor.dispatch(deleteReference(editor.state, position, node))
          editor.focus()
        }
        removeAnchor.append(remove)
        dom.append(open, removeAnchor)
        return { dom, stopEvent: () => true, ignoreMutation: () => true }
      }
    }
  })
  focusRequestedCaret()
})

watch(
  [model, () => historyEpoch],
  ([next, epoch], [, previousEpoch]) => {
    if (!view) return
    const doc = promptDocument(next)
    if (epoch !== previousEpoch) {
      insertions.clear()
      const state = createState()
      const caret = requestedCaret(state.doc)
      const previous = promptDraft(view.state.doc)
      const wasEmpty = previous.text === '' && previous.references.length === 0
      const position =
        caret ??
        (wasEmpty
          ? state.doc.content.size
          : Math.min(view.state.selection.head, doc.content.size))
      view.updateState(
        state.apply(
          state.tr.setSelection(TextSelection.create(state.doc, position))
        )
      )
      if (caret !== undefined) {
        view.focus()
        emit('caretRequestHandled')
      }
      emit('selectionChange')
      return
    }
    const start = view.state.doc.content.findDiffStart(doc.content)
    if (start === null) return
    const end = view.state.doc.content.findDiffEnd(doc.content)
    if (!end) return
    const overlap = Math.max(0, start - Math.min(end.a, end.b))
    const before = promptDraft(view.state.doc)
    const metadataOnly =
      before.text === next.text && sameComposerReferenceOrder(before, next)
    const transaction = view.state.tr.replace(
      start,
      end.a + overlap,
      doc.slice(start, end.b + overlap)
    )
    view.dispatch(
      closeHistory(
        transaction
          .setMeta('addToHistory', !metadataOnly)
          .setMeta('syncExternalModel', true)
      )
    )
  },
  { flush: 'post', deep: true }
)

watch(
  () => caretRequest,
  (request) => {
    if (request) focusRequestedCaret()
  },
  { flush: 'post' }
)

watch(
  () => [label, expanded, referenceMenuId, activeDescendant, searchHint],
  () => view?.setProps({})
)
watch(
  [
    () => skillPacks.catalogConfirmed,
    () => skillPacks.packs,
    () => builtinSkills.catalogConfirmed,
    () => builtinSkills.routesAvailable,
    () => builtinSkills.loadFailed,
    () => builtinSkills.skills
  ],
  resolvePastedSkillDescription
)
onBeforeUnmount(() => {
  insertions.clear()
  view?.destroy()
  view = undefined
})

function selection() {
  if (!view) return { start: 0, end: 0 }
  return {
    start: promptTextOffset(view.state.doc, view.state.selection.from),
    end: promptTextOffset(view.state.doc, view.state.selection.to)
  }
}

function insertText(text: string): void {
  if (!view) return
  view.dispatch(view.state.tr.insertText(text))
}

function replaceText(from: number, to: number, text: string): void {
  if (!view) return
  view.dispatch(
    view.state.tr.insertText(
      text,
      promptDocumentPosition(view.state.doc, from),
      promptDocumentPosition(view.state.doc, to)
    )
  )
}

function captureInsertion(from?: number, to?: number) {
  const insertion = {
    from: view
      ? from === undefined
        ? view.state.selection.from
        : promptDocumentPosition(view.state.doc, from)
      : 0,
    to: view
      ? to === undefined
        ? view.state.selection.to
        : promptDocumentPosition(view.state.doc, to)
      : 0
  }
  insertions.add(insertion)
  return {
    insert(reference: WorkflowReferenceMetadata) {
      if (!view || !insertions.delete(insertion)) return
      const node = inlinePromptSchema.nodes.workflow.create({
        id: reference.id,
        name: reference.name
      })
      const transaction = view.state.tr.replaceWith(
        insertion.from,
        insertion.to,
        node
      )
      const afterChip = insertion.from + node.nodeSize
      if (!transaction.doc.nodeAt(afterChip)?.text?.startsWith(' '))
        transaction.insertText(' ', afterChip)
      view.dispatch(
        transaction
          .setSelection(TextSelection.create(transaction.doc, afterChip + 1))
          .scrollIntoView()
      )
      view.focus()
    },
    cancel: () => insertions.delete(insertion)
  }
}

function selectSkill(
  reference: SkillReferenceMetadata,
  from?: number,
  to?: number
): boolean {
  if (!view) return false
  const { doc, selection } = view.state
  const position =
    from === undefined ? selection.from : promptDocumentPosition(doc, from)
  const end =
    to === undefined || promptTextOffset(doc, selection.to) === to
      ? selection.to
      : promptDocumentPosition(doc, to)
  const node = inlinePromptSchema.nodes.skill.create({
    ...reference,
    scope: skillScope
  })
  const transaction = view.state.tr.replaceWith(position, end, node)
  const after = position + node.nodeSize
  if (!transaction.doc.nodeAt(after)?.text?.startsWith(' '))
    transaction.insertText(' ', after)
  transaction.setSelection(TextSelection.create(transaction.doc, after + 1))
  const previous: number[] = []
  transaction.doc.forEach((item, offset) => {
    if (item.type === inlinePromptSchema.nodes.skill && offset !== position)
      previous.push(offset)
  })
  for (const offset of previous.reverse())
    transaction.delete(offset, offset + 1)
  view.dispatch(transaction.scrollIntoView())
  view.focus()
  return true
}

defineExpose({
  insertionPoint: () =>
    view
      ? promptInsertionPoint(view.state.doc, view.state.selection.head)
      : { textOffset: 0, referenceIndex: 0 },
  focus: () => view?.focus(),
  focusAtEnd: () => {
    if (!view) return
    view.dispatch(
      view.state.tr.setSelection(TextSelection.atEnd(view.state.doc))
    )
    view.focus()
  },
  selection,
  insertText,
  replaceText,
  selectSkill,
  captureInsertion
} satisfies PromptEditor)
</script>

<template>
  <div ref="host" class="flex flex-1 flex-col" />
</template>
