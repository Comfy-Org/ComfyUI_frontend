import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { Component } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'
import { i18n } from '@/i18n'
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'
import { createAgentRestClient } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

import StartScreenComposer from './StartScreenComposer.vue'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(
  import('@/workbench/extensions/agent/services/agent/agentRestClient'),
  () => ({ createAgentRestClient: vi.fn() })
)

const ComposerStub = defineComponent({
  props: { hasWorkflowTarget: { type: Boolean, default: false } },
  emits: ['send'],
  setup(props, { emit, expose }) {
    expose({ focus: () => {} })
    return () =>
      h(
        'button',
        {
          disabled: !props.hasWorkflowTarget,
          onClick: () => emit('send', 'make a cat', [], [])
        },
        'Send'
      )
  }
})

const telemetry = { trackAgentAttachButtonClicked: vi.fn() }

function dispatchDrag(
  target: Element,
  type: 'dragenter' | 'dragleave' | 'dragover' | 'drop',
  data: { files?: File[]; types?: string[] } = {}
): DragEvent {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', {
    value: { files: data.files ?? [], types: data.types ?? ['Files'] }
  })
  target.dispatchEvent(event)
  return event as DragEvent
}

function renderComposer(stub: Component = ComposerStub) {
  const composerStore = useAgentComposerStore()
  composerStore.activateDraft('blank:tab')
  const view = render(StartScreenComposer, {
    props: { uploadScope: 'new-tab-start:tab', draftKey: 'blank:tab' },
    global: { plugins: [i18n, getActivePinia()!], stubs: { Composer: stub } }
  })
  return { composerStore, ...view }
}

beforeEach(() => {
  vi.mocked(useTelemetry).mockReturnValue(telemetry as never)
  vi.mocked(createAgentRestClient).mockReturnValue({
    uploadImage: vi.fn(async (_file: File, name: string) => ({ name }))
  } as never)
  vi.mocked(fetch).mockResolvedValue(
    new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  )
})

describe('StartScreenComposer', () => {
  it('lets the agent composer send, and passes on the whole draft', () => {
    const { emitted } = renderComposer()
    const send = screen.getByRole('button', { name: 'Send' })

    expect(send).toBeEnabled()
    send.click()

    expect(emitted('send')).toEqual([
      [{ text: 'make a cat', attachments: [], workflowReferences: [] }]
    ])
  })

  it.for([
    { case: 'a bare Esc', init: {}, exits: true },
    { case: 'IME composition', init: { isComposing: true }, exits: false },
    { case: 'Safari keyCode 229', init: { keyCode: 229 }, exits: false },
    { case: 'Ctrl+Esc', init: { ctrlKey: true }, exits: false }
  ])('handles Esc ($case) -> exits=$exits', ({ init, exits }) => {
    const { emitted } = renderComposer()
    screen
      .getByRole('button', { name: 'Send' })
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })
      )
    expect('exit' in emitted()).toBe(exits)
  })

  it.for([
    {
      name: 'cat.png',
      body: 'pixels',
      type: 'image/png',
      tracksTelemetry: true
    },
    {
      name: 'flow.json',
      body: '{}',
      type: 'application/json',
      tracksTelemetry: true
    },
    {
      name: 'doc.pdf',
      body: 'pdf',
      type: 'application/pdf',
      tracksTelemetry: false
    }
  ])(
    'claims dropped $name and tracks telemetry=$tracksTelemetry',
    async ({ name, body, type, tracksTelemetry }) => {
      const { composerStore } = renderComposer()
      const file = new File([body], name, { type })

      const drop = dispatchDrag(
        screen.getByTestId('new-tab-start-composer'),
        'drop',
        { files: [file] }
      )

      expect(drop.defaultPrevented).toBe(true)
      if (tracksTelemetry) {
        await vi.waitFor(() =>
          expect(telemetry.trackAgentAttachButtonClicked).toHaveBeenCalledWith({
            method: 'drag_drop'
          })
        )
        expect(composerStore.attachments.map((item) => item.name)).toContain(
          name
        )
      } else {
        await vi.waitFor(() =>
          expect(composerStore.attachments).toHaveLength(1)
        )
        expect(telemetry.trackAgentAttachButtonClicked).not.toHaveBeenCalled()
      }
    }
  )

  it('shows drop feedback while a file drag is over the composer and clears it on leave or drop', async () => {
    renderComposer()
    const composer = screen.getByTestId('new-tab-start-composer')
    const send = screen.getByRole('button', { name: 'Send' })
    const hintText = i18n.global.t('agent.dragAndDropAssets')

    expect(screen.queryByRole('status')).toBeNull()

    dispatchDrag(composer, 'dragenter', { types: ['Files'] })
    expect(await screen.findByRole('status')).toHaveTextContent(hintText)
    expect(
      dispatchDrag(composer, 'dragover', { types: ['Files'] }).defaultPrevented
    ).toBe(true)

    dispatchDrag(send, 'dragenter', { types: ['Files'] })
    dispatchDrag(send, 'dragleave', { types: ['Files'] })
    expect(screen.getByRole('status')).toHaveTextContent(hintText)

    dispatchDrag(composer, 'dragleave', { types: ['Files'] })
    await vi.waitFor(() => expect(screen.queryByRole('status')).toBeNull())

    dispatchDrag(composer, 'dragenter', { types: ['Files'] })
    expect(await screen.findByRole('status')).toHaveTextContent(hintText)

    dispatchDrag(composer, 'drop', {
      files: [new File(['pixels'], 'cat.png', { type: 'image/png' })]
    })
    await vi.waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })

  it.for([
    { label: 'sidebar asset card', types: [MIME_ASSET_INFO, 'text/uri-list'] },
    { label: 'plain text or node drag', types: ['text/plain'] }
  ])(
    'ignores non-file drags ($label) without showing a hint or preventing drop',
    ({ types }) => {
      const { composerStore } = renderComposer()
      const composer = screen.getByTestId('new-tab-start-composer')

      dispatchDrag(composer, 'dragenter', { types })
      expect(screen.queryByRole('status')).toBeNull()
      expect(
        dispatchDrag(composer, 'dragover', { types }).defaultPrevented
      ).toBe(false)
      expect(
        dispatchDrag(composer, 'drop', { types, files: [] }).defaultPrevented
      ).toBe(false)
      expect(composerStore.attachments).toEqual([])
      expect(telemetry.trackAgentAttachButtonClicked).not.toHaveBeenCalled()
    }
  )

  it('drops the leading-icon inset once the draft has content', async () => {
    const hasContent = ref(false)
    const InsetStub = defineComponent({
      props: { inputClass: { type: String, default: '' } },
      setup(props, { expose }) {
        expose({ focus: () => {}, hasContent })
        return () =>
          h('div', { 'data-testid': 'inset', class: props.inputClass })
      }
    })
    renderComposer(InsetStub)
    await nextTick()
    expect(screen.getByTestId('inset')).toHaveClass('pl-7')

    hasContent.value = true
    await nextTick()
    expect(screen.getByTestId('inset')).not.toHaveClass('pl-7')
  })
})
