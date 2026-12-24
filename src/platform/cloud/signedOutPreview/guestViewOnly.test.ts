import { createMockLGraphNode } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
} from '@comfyorg/litegraph/litegraph'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { installGuestViewOnly } from '@/platform/cloud/signedOutPreview/guestViewOnly'
import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useApp } from '@/scripts/appInstance'

vi.mock(import('@/platform/cloud/signedOutPreview/signUpGate'), () => ({
  blockForSignUp: vi.fn(() => true),
}))

vi.mock(import('@/scripts/appInstance'), () => ({ useApp: vi.fn() }))

interface Scene {
  canvas: LGraphCanvas
  canvasElement: HTMLCanvasElement
  nodeUnderPointer: (node: LGraphNode | null) => void
}

function setUpScene(): Scene {
  const canvasElement = document.createElement('canvas')
  document.body.append(canvasElement)
  let hit: LGraphNode | null = null
  const canvas = fromPartial<LGraphCanvas>({
    canvas: canvasElement,
    read_only: false,
    graph: fromPartial<LGraph>({ getNodeOnPos: () => hit }),
    convertEventToCanvasOffset: () => [0, 0],
  })
  vi.mocked(useApp).mockReturnValue(fromPartial({ canvas }))
  onTestFinished(installGuestViewOnly())
  return {
    canvas,
    canvasElement,
    nodeUnderPointer: (node) => {
      hit = node
    },
  }
}

function element(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)
  const target = host.querySelector<HTMLElement>('[data-target]')
  if (!target) throw new Error('fixture has no [data-target]')
  return target
}

function pointer(
  type: 'pointerdown' | 'pointerup',
  init: Partial<PointerEventInit> = {},
): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 10,
    clientY: 10,
    ...init,
  })
}

function reaches(target: EventTarget, event: Event): boolean {
  let reached = false
  const listener = () => {
    reached = true
  }
  target.addEventListener(event.type, listener)
  target.dispatchEvent(event)
  target.removeEventListener(event.type, listener)
  return reached
}

describe('installGuestViewOnly', () => {
  it('puts the canvas in view-only mode', () => {
    const { canvas } = setUpScene()
    expect(canvas.read_only).toBe(true)
  })

  describe('a mouse press', () => {
    it.for([
      { case: 'empty canvas', html: '', button: 0, onCanvas: true },
      {
        case: 'the canvas with the middle button',
        html: '',
        button: 1,
        onCanvas: true,
      },
      {
        case: 'a zoom control',
        html: '<button data-testid="zoom-in-action" data-target>+</button>',
        button: 0,
        onCanvas: false,
      },
      {
        case: 'a button in a dialog',
        html: '<div role="dialog"><button data-target>Keep exploring</button></div>',
        button: 0,
        onCanvas: false,
      },
      {
        case: 'plain text in the page',
        html: '<p data-target>Blockout to Video</p>',
        button: 0,
        onCanvas: false,
      },
    ])('on $case goes through', ({ html, button, onCanvas }) => {
      const { canvasElement } = setUpScene()
      const target = onCanvas ? canvasElement : element(html)

      expect(reaches(target, pointer('pointerdown', { button }))).toBe(true)
      expect(blockForSignUp).not.toHaveBeenCalled()
    })

    it.for([
      {
        case: 'a node',
        html: '<div data-node-id="4"><span data-target>Hero</span></div>',
      },
      {
        case: 'a widget value',
        html: '<div data-node-id="4"><div role="combobox" data-target>hero.png</div></div>',
      },
      { case: 'the Run button', html: '<button data-target>Run</button>' },
      {
        case: 'a sidebar tab',
        html: '<div role="tab" data-target>Assets</div>',
      },
      {
        case: 'anything drawn as clickable',
        html: '<div style="cursor: pointer" data-target>Unsaved Workflow</div>',
      },
    ])('on $case opens the sign-up dialog instead', ({ html }) => {
      setUpScene()
      const target = element(html)

      expect(reaches(target, pointer('pointerdown'))).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it('on a node drawn on the canvas opens the sign-up dialog instead', () => {
      const { canvasElement, nodeUnderPointer } = setUpScene()
      nodeUnderPointer(createMockLGraphNode())

      expect(reaches(canvasElement, pointer('pointerdown'))).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it('with the right button opens the sign-up dialog instead', () => {
      const { canvasElement } = setUpScene()

      expect(
        reaches(canvasElement, pointer('pointerdown', { button: 2 })),
      ).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it('that was refused also loses its click', () => {
      setUpScene()
      const target = element('<button data-target>Run</button>')
      target.dispatchEvent(pointer('pointerdown'))

      expect(
        reaches(
          target,
          new MouseEvent('click', { bubbles: true, cancelable: true }),
        ),
      ).toBe(false)
    })
  })

  describe('a touch', () => {
    const touch = { pointerType: 'touch' }

    it('that drags across a node pans the canvas', () => {
      const { canvasElement, nodeUnderPointer } = setUpScene()
      nodeUnderPointer(createMockLGraphNode())

      const down = reaches(canvasElement, pointer('pointerdown', touch))
      const up = reaches(
        canvasElement,
        pointer('pointerup', { ...touch, clientX: 90, clientY: 140 }),
      )

      expect([down, up]).toEqual([true, true])
      expect(blockForSignUp).not.toHaveBeenCalled()
    })

    it('that taps a node opens the sign-up dialog', () => {
      const { canvasElement, nodeUnderPointer } = setUpScene()
      nodeUnderPointer(createMockLGraphNode())

      canvasElement.dispatchEvent(pointer('pointerdown', touch))
      const up = reaches(canvasElement, pointer('pointerup', touch))

      expect(up).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it('that pans twice in quick succession keeps panning', () => {
      const { canvasElement } = setUpScene()

      canvasElement.dispatchEvent(pointer('pointerdown', touch))
      canvasElement.dispatchEvent(
        pointer('pointerup', { ...touch, clientX: 90, clientY: 140 }),
      )
      const second = reaches(
        canvasElement,
        pointer('pointerdown', { ...touch, clientX: 12, clientY: 12 }),
      )

      expect(second).toBe(true)
      expect(blockForSignUp).not.toHaveBeenCalled()
    })

    it('that double-taps the empty canvas opens the sign-up dialog', () => {
      const { canvasElement } = setUpScene()

      canvasElement.dispatchEvent(pointer('pointerdown', touch))
      canvasElement.dispatchEvent(pointer('pointerup', touch))
      const second = reaches(canvasElement, pointer('pointerdown', touch))

      expect(second).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })
  })

  describe('the keyboard', () => {
    it.for([
      { case: 'Ctrl+Z', key: 'z', ctrlKey: true, metaKey: false },
      { case: 'Cmd+Shift+Z', key: 'z', ctrlKey: false, metaKey: true },
    ])('opens the sign-up dialog for $case', ({ key, ctrlKey, metaKey }) => {
      setUpScene()
      const event = new KeyboardEvent('keydown', {
        key,
        ctrlKey,
        metaKey,
        shiftKey: metaKey,
        bubbles: true,
        cancelable: true,
      })

      expect(reaches(document.body, event)).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it('opens the sign-up dialog for typing in a field', () => {
      setUpScene()
      const field = element('<textarea data-target></textarea>')

      expect(
        reaches(
          field,
          new KeyboardEvent('keydown', { key: 'a', bubbles: true }),
        ),
      ).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it.for(['Enter', ' '])(
      'opens the sign-up dialog instead of pressing a widget button with %j',
      (key) => {
        setUpScene()
        const button = element(
          '<div data-node-id="1"><button data-target>Add</button></div>',
        )
        const press = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
        })

        expect(reaches(button, press)).toBe(false)
        expect(press.defaultPrevented).toBe(true)
        expect(
          reaches(button, new KeyboardEvent('keyup', { key, bubbles: true })),
        ).toBe(false)
        expect(blockForSignUp).toHaveBeenCalledOnce()
      },
    )

    it('refuses the click a key press makes on a button outside the view controls', () => {
      setUpScene()
      const button = element('<button data-target>Queue</button>')

      expect(
        reaches(button, new MouseEvent('click', { bubbles: true, detail: 0 })),
      ).toBe(false)
    })

    it('opens the sign-up dialog for arrow keys on a focused slider', () => {
      setUpScene()
      const slider = element(
        '<div data-node-id="1"><div role="slider" tabindex="0" data-target></div></div>',
      )

      expect(
        reaches(
          slider,
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
        ),
      ).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it('lets Tab move focus past a widget', () => {
      setUpScene()
      const button = element(
        '<div data-node-id="1"><button data-target>Add</button></div>',
      )

      expect(
        reaches(
          button,
          new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
        ),
      ).toBe(true)
      expect(blockForSignUp).not.toHaveBeenCalled()
    })

    it.for([
      { case: 'text input', html: '<input readonly data-target>' },
      { case: 'text area', html: '<textarea readonly data-target></textarea>' },
    ])('lets Tab move focus out of a graph $case', ({ html }) => {
      setUpScene()
      const field = element(`<div data-node-id="1">${html}</div>`)

      expect(
        reaches(
          field,
          new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
        ),
      ).toBe(true)
      expect(
        reaches(
          field,
          new KeyboardEvent('keydown', { key: 'a', bubbles: true }),
        ),
      ).toBe(false)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it("lets the keyboard press the banner's buttons", () => {
      setUpScene()
      const button = element(
        '<div data-testid="signed-out-preview-banner"><button data-target>Sign in to run</button></div>',
      )

      expect(
        reaches(
          button,
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        ),
      ).toBe(true)
      expect(
        reaches(button, new MouseEvent('click', { bubbles: true, detail: 0 })),
      ).toBe(true)
      expect(blockForSignUp).not.toHaveBeenCalled()
    })

    it('lets other keys through to the shortcuts', () => {
      setUpScene()

      expect(
        reaches(
          document.body,
          new KeyboardEvent('keydown', { key: '.', bubbles: true }),
        ),
      ).toBe(true)
      expect(blockForSignUp).not.toHaveBeenCalled()
    })
  })

  it.for(['contextmenu', 'paste', 'drop'])(
    'opens the sign-up dialog instead of a %s on the canvas',
    (type) => {
      const { canvasElement } = setUpScene()
      const event = new Event(type, { bubbles: true, cancelable: true })

      expect(reaches(canvasElement, event)).toBe(false)
      expect(event.defaultPrevented).toBe(true)
      expect(blockForSignUp).toHaveBeenCalledOnce()
    },
  )

  describe('commands', () => {
    it('run only for looking around the graph', async () => {
      setUpScene()
      const store = useCommandStore()
      const zoom = vi.fn()
      const queue = vi.fn()
      store.registerCommand({ id: 'Comfy.Canvas.ZoomIn', function: zoom })
      store.registerCommand({ id: 'Comfy.QueuePrompt', function: queue })

      await store.execute('Comfy.Canvas.ZoomIn')
      await store.execute('Comfy.QueuePrompt')

      expect(zoom).toHaveBeenCalledOnce()
      expect(queue).not.toHaveBeenCalled()
      expect(blockForSignUp).toHaveBeenCalledOnce()
    })

    it('all run again once the guard is uninstalled', async () => {
      const canvasElement = document.createElement('canvas')
      const canvas = fromPartial<LGraphCanvas>({
        canvas: canvasElement,
        read_only: false,
      })
      vi.mocked(useApp).mockReturnValue(fromPartial({ canvas }))
      const uninstall = installGuestViewOnly()
      const store = useCommandStore()
      const queue = vi.fn()
      store.registerCommand({ id: 'Comfy.QueuePrompt', function: queue })

      uninstall()
      await store.execute('Comfy.QueuePrompt')

      expect(queue).toHaveBeenCalledOnce()
      expect(canvas.read_only).toBe(false)
      expect(blockForSignUp).not.toHaveBeenCalled()
    })
  })
})
