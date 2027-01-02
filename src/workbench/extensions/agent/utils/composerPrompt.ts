import type {
  ComposerInsertionPoint,
  ComposerPrompt,
  ComposerReference,
} from '@/workbench/extensions/agent/types/composerPrompt'
import {
  composerReferenceKey,
  composerReferenceName,
} from '@/workbench/extensions/agent/types/composerPrompt'
import type { PromptSnapshot } from '@/workbench/extensions/agent/types/workflowReference'

import { assetReferenceText, nodeReferenceText } from './agentMessageText'
import { promptReferenceParts } from './promptReferenceParts'
import { serializeSkillReference } from './skillReferenceText'

export function insertComposerReference(
  prompt: ComposerPrompt,
  reference: ComposerReference,
  insertion: ComposerInsertionPoint,
): { prompt: ComposerPrompt; insertion: ComposerInsertionPoint } {
  const textOffset = Math.min(
    prompt.text.length,
    Math.max(0, insertion.textOffset),
  )
  const referenceIndex = Math.min(
    prompt.references.length,
    Math.max(0, insertion.referenceIndex),
  )
  const needsSpace = prompt.text[textOffset] !== ' '
  const references = prompt.references.map((item, index) => ({
    ...item,
    textOffset:
      needsSpace &&
      (item.textOffset > textOffset ||
        (item.textOffset === textOffset && index >= referenceIndex))
        ? item.textOffset + 1
        : item.textOffset,
  }))
  references.splice(referenceIndex, 0, { ...reference, textOffset })
  let caretReferenceIndex = referenceIndex + 1
  while (references[caretReferenceIndex]?.textOffset === textOffset)
    caretReferenceIndex++
  return {
    prompt: {
      text: needsSpace
        ? `${prompt.text.slice(0, textOffset)} ${prompt.text.slice(textOffset)}`
        : prompt.text,
      references,
    },
    insertion: {
      textOffset: textOffset + 1,
      referenceIndex: caretReferenceIndex,
    },
  }
}

const UNSPACED_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u

function wantsSpaceBetween(before: string, after: string): boolean {
  return (
    before !== '' &&
    after !== '' &&
    !/\s/.test(before) &&
    !/\s/.test(after) &&
    !/[\p{Pe}\p{Pf}\p{Po}]/u.test(after) &&
    !(UNSPACED_SCRIPT.test(before) && UNSPACED_SCRIPT.test(after))
  )
}

/** Separates dictated text from its neighbors the way the user would type it. */
export function spaceDictatedText(
  before: string,
  text: string,
  after: string,
): string {
  const lead = wantsSpaceBetween(before.slice(-1), text.slice(0, 1)) ? ' ' : ''
  const trail = wantsSpaceBetween(text.slice(-1), after.slice(0, 1)) ? ' ' : ''
  return `${lead}${text}${trail}`
}

export function insertDictatedText(
  prompt: ComposerPrompt,
  dictated: string,
  insertion: ComposerInsertionPoint,
): ComposerPrompt {
  const offset = Math.min(prompt.text.length, Math.max(0, insertion.textOffset))
  const before = prompt.text.slice(0, offset)
  const after = prompt.text.slice(offset)
  const text = spaceDictatedText(before, dictated, after)
  return {
    text: `${before}${text}${after}`,
    references: prompt.references.map((item, index) => ({
      ...item,
      textOffset:
        item.textOffset > offset ||
        (item.textOffset === offset && index >= insertion.referenceIndex)
          ? item.textOffset + text.length
          : item.textOffset,
    })),
  }
}

export function composerPromptForSend(prompt: ComposerPrompt): PromptSnapshot {
  let text = ''
  let offset = 0
  const workflowReferences: PromptSnapshot['workflowReferences'] = []
  let skillReference: PromptSnapshot['skillReference']
  for (const reference of prompt.references) {
    text += prompt.text.slice(offset, reference.textOffset)
    offset = reference.textOffset
    if (reference.kind === 'workflow') {
      const { kind: _kind, ...workflow } = reference
      workflowReferences.push({ ...workflow, textOffset: text.length })
    } else if (reference.kind === 'skill') {
      const {
        kind: _kind,
        scope: _scope,
        resolvePastedName: _resolvePastedName,
        ...skill
      } = reference
      skillReference = {
        ...skill,
        textOffset: text.length,
        workflowIndex: workflowReferences.length,
      }
    } else if (reference.kind !== 'error') {
      const name = composerReferenceName(reference)
      text +=
        reference.kind === 'node'
          ? nodeReferenceText(name)
          : assetReferenceText(name)
    }
  }
  return {
    text: text + prompt.text.slice(offset),
    workflowReferences,
    ...(skillReference ? { skillReference } : {}),
  }
}

export function sameComposerReferenceOrder(
  a: ComposerPrompt,
  b: ComposerPrompt,
): boolean {
  return (
    a.references.length === b.references.length &&
    a.references.every(
      (reference, index) =>
        composerReferenceKey(reference) ===
        composerReferenceKey(b.references[index]),
    )
  )
}

export function promptSkillCount(
  prompt: Pick<ComposerPrompt, 'references'>,
): 0 | 1 {
  return prompt.references.some((reference) => reference.kind === 'skill')
    ? 1
    : 0
}

export function composerPromptForSubmission(
  prompt: ComposerPrompt,
): Pick<PromptSnapshot, 'text' | 'workflowReferences'> {
  const snapshot = composerPromptForSend(prompt)
  let text = ''
  const workflowReferences: PromptSnapshot['workflowReferences'] = []
  for (const part of promptReferenceParts(
    snapshot.text,
    snapshot.workflowReferences,
    snapshot.skillReference,
  )) {
    if (part.type === 'text') text += part.text
    else if (part.type === 'skill')
      text += serializeSkillReference(part.reference)
    else workflowReferences.push({ ...part.reference, textOffset: text.length })
  }
  return { text, workflowReferences }
}
