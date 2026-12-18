import {
  groupNodeIds,
  widgetValueIn
} from '@/platform/extApi/simulacra/readerNodes'
import { abortPrompt } from '@/platform/extApi/promptPipeline'
import { t } from '@/platform/extApi/schema'
import {
  defineCommand,
  defineComponent,
  defineNodeSpec,
  defineSetting,
  defineStorage
} from '@/platform/extApi/tokens'
import type { PendingNodeId } from '@/platform/extApi/types'
import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

/** Op 9: `dynamicPrompts` in deterministic `'expand'` prompt pipeline stage. */
export const activateDynamicPromptsHybrid: SimulacrumActivate = (ctx) => {
  ctx.queue.registerPromptTransform({
    id: 'comfy:dynamicPrompts',
    stage: 'expand',
    transform({ widgetMeta, value }) {
      if (!widgetMeta.dynamicPrompts || typeof value !== 'string') return value
      return value.replace(/\{([^{}]+)\}/g, (_, choices: string) => {
        const parts = choices.split('|')
        return parts[0] ?? ''
      })
    }
  })
}

/** Op 10: `groupOptions` using `getGroupNodeIds`, `measureNodesBounds`, and 1-undo atomic bypass. */
const AddGroupCmd = defineCommand('comfy:addGroup', {
  label: 'Add Group for Selected Nodes'
})
const FitGroupCmd = defineCommand('comfy:fitGroup', {
  label: 'Fit Group to Nodes'
})
const BypassGroupCmd = defineCommand('comfy:bypassGroup', {
  label: 'Bypass Group Nodes'
})

export const activateGroupOptionsHybrid: SimulacrumActivate = (ctx) => {
  ctx.menus.addAction({
    command: AddGroupCmd,
    target: 'canvas',
    when: ({ doc }) => doc.getSelection().length > 0,
    run({ doc }) {
      const bounds = doc.measureNodesBounds(doc.getSelection(), { padding: 30 })
      if (bounds) {
        doc.edit((tx) => tx.addGroup({ title: 'Group', bounds }))
      }
    }
  })

  ctx.menus.addAction({
    command: FitGroupCmd,
    target: 'group',
    when: ({ groupId }) => groupId !== undefined,
    run({ doc, groupId }) {
      if (!groupId) return
      const bounds = doc.measureNodesBounds(groupNodeIds(doc, groupId), {
        padding: 30
      })
      if (bounds) {
        doc.edit((tx) => tx.group(groupId).bounds(bounds))
      }
    }
  })

  ctx.menus.addAction({
    command: BypassGroupCmd,
    target: 'group',
    when: ({ groupId }) => groupId !== undefined,
    run({ doc, groupId }) {
      if (!groupId) return
      const members = groupNodeIds(doc, groupId)
      if (members.length === 0) return
      doc.edit((tx) => {
        for (const id of members) tx.node(id).mode('bypass')
      })
    }
  })
}

/** Op 11: `editAttention` via typed setting + single-winner host text command keymap. */
export const AttentionDeltaSetting = defineSetting(
  'Comfy.EditAttention.Delta',
  t.number({
    name: 'Ctrl+up/down precision',
    min: 0.01,
    max: 0.5,
    step: 0.01,
    default: 0.05
  })
)

export const activateEditAttentionHybrid: SimulacrumActivate = (ctx) => {
  ctx.settings.register(AttentionDeltaSetting)

  const registerDir = (id: string, keybinding: string, dir: 1 | -1) => {
    ctx.editors.registerTextCommand({
      id,
      keybinding,
      inputTypes: ['STRING'],
      apply({ text, selectionStart, selectionEnd }) {
        if (selectionEnd <= selectionStart) return undefined
        const delta = ctx.settings.get(AttentionDeltaSetting) * dir
        const selected = text.slice(selectionStart, selectionEnd)
        const weight = Number((1 + delta).toFixed(2))
        const wrapped = `(${selected}:${weight})`
        const nextText =
          text.slice(0, selectionStart) + wrapped + text.slice(selectionEnd)
        return {
          text: nextText,
          selectionStart,
          selectionEnd: selectionStart + wrapped.length
        }
      }
    })
  }

  registerDir('comfy:attentionUp', 'Ctrl+ArrowUp', 1)
  registerDir('comfy:attentionDown', 'Ctrl+ArrowDown', -1)
}

/** Op 12: `saveImageExtraOutput` in `'template'` stage (runs cleanly after `'expand'`). */
export const SrAliasComponent = defineComponent('comfy:srAlias', {
  target: 'node',
  persist: true,
  schema: t.string()
})

export const activateSaveImageTemplatesHybrid: SimulacrumActivate = (ctx) => {
  ctx.components.register(SrAliasComponent)

  ctx.queue.registerPromptTransform({
    id: 'comfy:saveImageTemplates',
    stage: 'template',
    transform({ doc, node, widget, value }) {
      if (
        !node.type.startsWith('Save') ||
        widget.name !== 'filename_prefix' ||
        typeof value !== 'string'
      ) {
        return value
      }
      return value.replace(/%([^.%]+)\.([^%]+)%/g, (full, alias, field) => {
        const target = doc
          .queryNodes({ scope: 'all' })
          .find(
            (n) =>
              doc.getComponent(SrAliasComponent, n.id) === alias ||
              n.title === alias
          )
        if (!target) return full
        const val = widgetValueIn(doc, target.id, field)
        return val === undefined ? full : String(val)
      })
    }
  })
}

/** Op 13: Async `'prepare'` stage (`webcamCapture`) with scoped upload + clean abort. */
export function createWebcamCaptureHybrid(
  captureFrame: (signal: AbortSignal) => Promise<Blob | undefined>
): SimulacrumActivate {
  return (ctx) => {
    ctx.queue.registerPromptTransform({
      id: 'comfy:webcamCapture',
      stage: 'prepare',
      async transform({ node, widget, value }, { assets, present, signal }) {
        if (node.type !== 'WebcamCapture' || widget.name !== 'image') {
          return value
        }
        const blob = await captureFrame(signal)
        if (!blob) {
          ctx.ui.notify({
            severity: 'warn',
            summary: 'Webcam not ready — queue cancelled'
          })
          return abortPrompt('Webcam frame unavailable')
        }
        const uploaded = await assets.upload(blob, {
          type: 'temp',
          filename: 'webcam.png'
        })
        if (!uploaded) return abortPrompt('Webcam upload unavailable')
        present.setPreview(node.id, [{ url: uploaded.url, kind: 'image' }])
        return uploaded.name
      }
    })
  }
}

/** Op 14: `imageCompositor` presentation constraints + explicit audited `requestEdit` escape hatch. */
const ImageCompositorSpec = defineNodeSpec('ImageCompositor', {
  widgets: {
    compositor_state: t.string({ default: '' })
  }
})

export const activateImageCompositorHybrid: SimulacrumActivate = (ctx) => {
  ctx.present.forNode(ImageCompositorSpec, () => ({
    node: { minSize: [420, 460], hideOutputImages: true },
    widgets: { compositor_state: { state: 'hidden' } }
  }))

  ctx.queue.onNodeExecuted(({ docUid, nodeId, nodeType, output }, present) => {
    if (nodeType !== 'ImageCompositor') return
    if (Array.isArray(output.layers)) {
      present.setNodeData(nodeId, 'compositor:layers', output.layers)
    }
    if (output.compositor_state_stale === true) {
      present.requestEdit(docUid, 'compositor:reset-stale-state', (tx) => {
        tx.node(nodeId).widgets({ compositor_state: '' })
      })
    }
  })
}

/** Op 15: `previewAny` ephemeral component + non-serialized companion widget (`attachToNodeTypes`). */
export const PreviewTextComponent = defineComponent('comfy:previewText', {
  target: 'node',
  persist: false,
  schema: t.object({
    text: t.string(),
    mode: t.enum(['markdown', 'plain'])
  })
})

export const activatePreviewAnyHybrid: SimulacrumActivate = (ctx) => {
  ctx.components.register(PreviewTextComponent)

  ctx.queue.onNodeExecuted(({ nodeId, nodeType, output }, present) => {
    if (nodeType !== 'PreviewAny' && nodeType !== 'SaveText') return
    const text = Array.isArray(output.text)
      ? output.text.map(String).join('\n')
      : String(output.text ?? '')
    present.setComponent(nodeId, PreviewTextComponent, {
      text,
      mode: 'markdown'
    })
  })

  ctx.widgets.attachToNodeTypes(['PreviewAny', 'SaveText'], {
    id: 'preview_text',
    sizing: { minHeight: 96 },
    render(el, _binding, signal) {
      el.dataset.companionWidget = 'preview_text'
      signal.addEventListener('abort', () => el.replaceChildren(), {
        once: true
      })
    }
  })
}

/** Op 16: `nodeTemplates` typed storage + atomic `PendingNodeId` template insert. */
export const NodeTemplatesStorage = defineStorage(
  'node-templates.json',
  t.array(
    t.object({
      name: t.string(),
      nodes: t.array(
        t.object({
          key: t.string(),
          type: t.string(),
          dx: t.number(),
          dy: t.number()
        })
      ),
      links: t.array(
        t.object({
          from: t.string(),
          outSlot: t.string(),
          to: t.string(),
          inSlot: t.string()
        })
      )
    })
  ),
  { default: [] }
)

const InsertDefaultTemplateCmd = defineCommand('comfy:insertFirstTemplate', {
  label: 'Insert First Saved Template'
})

export const activateNodeTemplatesHybrid: SimulacrumActivate = (ctx) => {
  ctx.menus.addAction({
    command: InsertDefaultTemplateCmd,
    target: 'canvas',
    async run({ doc }) {
      const list = await ctx.storage.get(NodeTemplatesStorage)
      const tpl = list.at(0)
      if (!tpl) return
      doc.edit((tx) => {
        const refs = new Map<string, PendingNodeId>()
        for (const n of tpl.nodes) {
          const draft = tx.addNode(n.type, {
            position: { x: 100 + n.dx, y: 100 + n.dy }
          })
          refs.set(n.key, draft.id as PendingNodeId)
        }
        for (const l of tpl.links) {
          const src = refs.get(l.from)
          const dst = refs.get(l.to)
          if (src && dst) {
            tx.connect(
              { nodeId: src, slot: { slot: l.outSlot } },
              { nodeId: dst, slot: { slot: l.inSlot } }
            )
          }
        }
      })
    }
  })
}

/** Op 17: Reactive `appChrome` presentation for cloud badges & feedback buttons. */
const SendCloudFeedbackCmd = defineCommand('comfy:cloudFeedback', {
  label: 'Send Cloud Feedback'
})

export const activateCloudChromeHybrid: SimulacrumActivate = (ctx) => {
  ctx.present.appChrome((env) => ({
    topBarBadges: env.isCloud
      ? [{ id: 'cloud-beta', text: 'Cloud Beta', tone: 'info' }]
      : [],
    actionBarButtons: env.isCloud
      ? [
          {
            id: 'feedback',
            commandId: SendCloudFeedbackCmd.id,
            icon: 'pi-comment',
            label: 'Feedback'
          }
        ]
      : []
  }))

  ctx.commands.register(SendCloudFeedbackCmd, () => {
    ctx.ui.notify({ severity: 'info', summary: 'Opened cloud feedback form' })
  })
}
