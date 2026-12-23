import { zMediaKindSchema } from '@comfyorg/assets-core/media'
import { isNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { Schema } from '@tiptap/pm/model'
import type { Node } from '@tiptap/pm/model'

import {
  MAX_DESCRIPTION_CODE_POINTS,
  MAX_NAME_LENGTH,
  PACK_NAME_PATTERN,
  codePointLength,
} from '@/platform/skills/types'
import type {
  ComposerInsertionPoint,
  ComposerPrompt,
  ComposerReference,
} from '@/workbench/extensions/agent/types/composerPrompt'
import {
  assetReferenceText,
  nodeReferenceText,
} from '@/workbench/extensions/agent/utils/agentMessageText'

function isSkillName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && PACK_NAME_PATTERN.test(name)
}

/** Typing opens the skill menu only at the text start or after whitespace. */
export function pastedSkillCommand(doc: Node, position: number, text: string) {
  if (!/(?:^|\s)$/.test(doc.textBetween(0, position, '', ''))) return
  const match = /^\/(\S+)(?=\s|$)/.exec(text)
  if (!match || !isSkillName(match[1])) return
  return { name: match[1], suffix: text.slice(match[0].length) }
}

export const inlinePromptSchema = new Schema({
  nodes: {
    doc: { content: 'inline*', whitespace: 'pre' },
    text: { group: 'inline' },
    skill: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: {
        name: {},
        description: {},
        scope: {},
        resolvePastedName: { default: false },
      },
      toDOM: (node) => [
        'span',
        {
          'data-comfy-skill': '1',
          'data-skill-name': node.attrs.name,
          'data-skill-description': node.attrs.description,
        },
        `/${node.attrs.name}`,
      ],
      parseDOM: [
        {
          tag: 'span[data-comfy-skill="1"]',
          getAttrs(element) {
            const name = element.getAttribute('data-skill-name')
            const description = element.getAttribute('data-skill-description')
            return name &&
              isSkillName(name) &&
              description !== null &&
              codePointLength(description) <= MAX_DESCRIPTION_CODE_POINTS &&
              element.textContent === `/${name}`
              ? { name, description, scope: '' }
              : false
          },
        },
      ],
    },
    workflow: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: { id: {}, name: {}, unavailable: { default: false } },
      toDOM: (node) => [
        'span',
        {
          'data-comfy-workflow': '1',
          'data-workflow-id': node.attrs.id,
          'data-workflow-unavailable': String(node.attrs.unavailable),
        },
        node.attrs.name,
      ],
      parseDOM: [
        {
          tag: 'span[data-comfy-workflow="1"]',
          getAttrs(element) {
            const id = element.getAttribute('data-workflow-id')?.trim()
            const name = element.textContent
            return id && name.trim()
              ? {
                  id,
                  name,
                  unavailable:
                    element.getAttribute('data-workflow-unavailable') ===
                    'true',
                }
              : false
          },
        },
      ],
    },
    node: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: {
        id: {},
        name: {},
        scope: {},
        locatorId: { default: null },
        hostPath: { default: null },
        address: { default: null },
      },
      toDOM: (node) => [
        'span',
        { 'data-node-id': node.attrs.id },
        nodeReferenceText(
          `${node.attrs.name} #${node.attrs.address ?? node.attrs.id}`,
        ),
      ],
    },
    asset: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: {
        id: {},
        name: {},
        ref: {},
        previewUrl: { default: null },
        mediaUrl: { default: null },
        mediaKind: { default: null },
        uploading: { default: false },
      },
      toDOM: (node) => [
        'span',
        { 'data-asset-id': node.attrs.id },
        assetReferenceText(node.attrs.name),
      ],
    },
    error: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: { id: {}, context: {} },
      toDOM: (node) => [
        'span',
        { 'data-error-context': '1' },
        String(node.attrs.context?.label ?? ''),
      ],
    },
  },
})

function promptReferenceNode(reference: ComposerReference): Node {
  switch (reference.kind) {
    case 'skill':
      return inlinePromptSchema.nodes.skill.create({
        name: reference.name,
        description: reference.description,
        scope: reference.scope,
        resolvePastedName: reference.resolvePastedName === true,
      })
    case 'workflow':
      return inlinePromptSchema.nodes.workflow.create({
        id: reference.id,
        name: reference.name,
        unavailable: reference.unavailable === true,
      })
    case 'node':
      return inlinePromptSchema.nodes.node.create({
        id: reference.node.id,
        name: reference.node.title,
        locatorId: reference.node.locatorId,
        hostPath: reference.node.hostPath ?? null,
        address: reference.node.address ?? null,
        scope: reference.scope,
      })
    case 'asset':
      return inlinePromptSchema.nodes.asset.create({ ...reference.attachment })
    case 'error':
      return inlinePromptSchema.nodes.error.create({
        id: reference.id,
        context: reference.context,
      })
  }
}

export function promptDocument(prompt: ComposerPrompt): Node {
  const content: Node[] = []
  let offset = 0
  for (const reference of prompt.references) {
    const next = Math.max(
      offset,
      Math.min(prompt.text.length, reference.textOffset),
    )
    if (next > offset)
      content.push(inlinePromptSchema.text(prompt.text.slice(offset, next)))
    content.push(promptReferenceNode(reference))
    offset = next
  }
  if (offset < prompt.text.length)
    content.push(inlinePromptSchema.text(prompt.text.slice(offset)))
  return inlinePromptSchema.nodes.doc.create(null, content)
}

function assetNodeReference(
  node: Node,
  id: string,
  name: string,
  textOffset: number,
): ComposerReference | undefined {
  const { ref, previewUrl, mediaUrl, uploading } = node.attrs
  const mediaKind = zMediaKindSchema.safeParse(node.attrs.mediaKind).data
  if (typeof ref !== 'string') return
  return {
    kind: 'asset',
    textOffset,
    attachment: {
      id,
      name,
      ref,
      ...(typeof previewUrl === 'string' ? { previewUrl } : {}),
      ...(typeof mediaUrl === 'string' ? { mediaUrl } : {}),
      ...(mediaKind ? { mediaKind } : {}),
      ...(uploading === true ? { uploading: true } : {}),
    },
  }
}

function skillNodeReference(
  node: Node,
  textOffset: number,
): ComposerReference | undefined {
  const { name, description, scope, resolvePastedName } = node.attrs
  if (
    typeof name !== 'string' ||
    typeof description !== 'string' ||
    typeof scope !== 'string'
  )
    return
  return {
    kind: 'skill',
    name,
    description,
    scope,
    textOffset,
    ...(resolvePastedName === true ? { resolvePastedName: true as const } : {}),
  }
}

function errorNodeReference(
  node: Node,
  textOffset: number,
): ComposerReference | undefined {
  const { id, context } = node.attrs
  if (typeof id !== 'string' || context == null || typeof context !== 'object')
    return
  return { kind: 'error', id, context, textOffset }
}

function canvasNodeReference(
  node: Node,
  id: string,
  name: string,
  textOffset: number,
): ComposerReference | undefined {
  const { scope, locatorId, address } = node.attrs
  const hostPath: unknown = node.attrs.hostPath
  if (typeof scope !== 'string') return
  return {
    kind: 'node',
    scope,
    textOffset,
    node: {
      id,
      title: name,
      ...(isNodeLocatorId(locatorId) ? { locatorId } : {}),
      ...(Array.isArray(hostPath) &&
      hostPath.every((id: unknown) => typeof id === 'string')
        ? { hostPath }
        : {}),
      ...(typeof address === 'string' ? { address } : {}),
    },
  }
}

export function promptNodeReference(
  node: Node,
  textOffset: number,
): ComposerReference | undefined {
  if (node.type === inlinePromptSchema.nodes.skill)
    return skillNodeReference(node, textOffset)
  if (node.type.name === 'error') return errorNodeReference(node, textOffset)
  const { id, name } = node.attrs
  if (typeof id !== 'string' || typeof name !== 'string') return
  if (node.type.name === 'workflow')
    return {
      kind: 'workflow',
      id,
      name,
      textOffset,
      ...(node.attrs.unavailable === true ? { unavailable: true } : {}),
    }
  if (node.type.name === 'node')
    return canvasNodeReference(node, id, name, textOffset)
  if (node.type.name === 'asset')
    return assetNodeReference(node, id, name, textOffset)
}

export function promptDraft(doc: Node): ComposerPrompt {
  let text = ''
  const references: ComposerReference[] = []
  doc.forEach((node) => {
    if (node.isText) text += node.text
    else {
      const reference = promptNodeReference(node, text.length)
      if (reference) references.push(reference)
    }
  })
  return { text, references }
}

export function promptTextOffset(doc: Node, position: number): number {
  return doc.textBetween(0, position, '', '').length
}

export function promptInsertionPoint(
  doc: Node,
  position: number,
): ComposerInsertionPoint {
  let referenceIndex = 0
  doc.forEach((node, offset) => {
    if (!node.isText && offset < position) referenceIndex++
  })
  return { textOffset: promptTextOffset(doc, position), referenceIndex }
}

export function promptInsertionPosition(
  doc: Node,
  point: ComposerInsertionPoint,
): number {
  let text = 0
  let references = 0
  let position: number | undefined
  doc.forEach((node, offset) => {
    if (position !== undefined) return
    const atReference = references === point.referenceIndex
    if (node.isText) {
      if (
        atReference &&
        point.textOffset >= text &&
        point.textOffset <= text + node.nodeSize
      )
        position = offset + point.textOffset - text
      text += node.nodeSize
      return
    }
    if (atReference && point.textOffset === text) position = offset
    references++
  })
  return position ?? doc.content.size
}

export function promptDocumentPosition(doc: Node, textOffset: number): number {
  let text = 0
  let position = 0
  doc.forEach((node, offset) => {
    if (node.isText && textOffset >= text && textOffset <= text + node.nodeSize)
      position = offset + textOffset - text
    else if (!node.isText && textOffset === text)
      position = offset + node.nodeSize
    if (node.isText) text += node.nodeSize
  })
  return position
}
