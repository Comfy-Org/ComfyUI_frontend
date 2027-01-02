import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import {
  addPackNode,
  countColor,
  nodeScreenRect,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import type { Page } from '@playwright/test'

export const SPEECH_SETTING =
  'Comfy.Settings.alekpet.ExtrasNode.SpeechAndRecognationSpeech'

export async function addIdeNode(comfyPage: ComfyPage) {
  const id = await addPackNode(comfyPage, 'IDENode', [150, 150], [500, 500])
  await expect
    .poll(
      () =>
        comfyPage.page.evaluate(
          (nodeId) =>
            !!window
              .app!.graph.getNodeById(nodeId)
              ?.widgets?.some((widget) => widget.name === 'update_node'),
          id,
        ),
      { message: 'IDE node finished onNodeCreated' },
    )
    .toBe(true)
  return id
}

export async function imageTypeLabelPixels(
  comfyPage: ComfyPage,
  nodeId: NodeId,
) {
  const rect = await nodeScreenRect(comfyPage, nodeId)
  return countColor(
    comfyPage,
    { x: rect.x + 30, y: rect.y, width: rect.width - 30, height: 160 },
    [100, 181, 246],
    30,
  )
}

export const HEARD = 'a red fox'

export async function stubSpeech(page: Page) {
  await page.addInitScript((heard) => {
    const spoken: string[] = []
    Object.defineProperty(window, '__spoken', { value: spoken })
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speaking: false,
        getVoices: () => [],
        speak: (utterance: SpeechSynthesisUtterance) => {
          spoken.push(utterance.text)
        },
        cancel: () => {},
      },
    })
    class HeardRecognition extends EventTarget {
      lang = ''
      continuous = false
      interimResults = false
      start() {
        queueMicrotask(() => {
          this.dispatchEvent(
            Object.assign(new Event('result'), {
              results: [[{ transcript: heard }]],
            }),
          )
          this.dispatchEvent(new Event('end'))
        })
      }
      stop() {}
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: HeardRecognition,
    })
    Object.defineProperty(window, 'webkitSpeechRecognition', {
      configurable: true,
      value: HeardRecognition,
    })
  }, HEARD)
}

export async function spokenTexts(comfyPage: ComfyPage) {
  return comfyPage.page.evaluate(() => Reflect.get(window, '__spoken'))
}

export async function promptText(comfyPage: ComfyPage, nodeId: NodeId) {
  return comfyPage.page.evaluate(
    (id) =>
      window
        .app!.graph.getNodeById(id)
        ?.widgets?.find((widget) => widget.name === 'text')?.value,
    nodeId,
  )
}

export async function setPromptText(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  text: string,
) {
  await comfyPage.page.evaluate(
    ({ id, text }) => {
      const widget = window
        .app!.graph.getNodeById(id)
        ?.widgets?.find((candidate) => candidate.name === 'text')
      if (widget) widget.value = text
    },
    { id: nodeId, text },
  )
}
