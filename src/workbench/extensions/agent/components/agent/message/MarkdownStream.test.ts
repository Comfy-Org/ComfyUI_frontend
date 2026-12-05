import { render as renderComponent, screen } from '@testing-library/vue'
import type { RenderOptions } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'

import MarkdownStream from './MarkdownStream.vue'

function renderMarkdownStream(options: RenderOptions<typeof MarkdownStream>) {
  return renderComponent(MarkdownStream, {
    ...options,
    global: { ...options.global, plugins: [i18n] }
  })
}

describe('MarkdownStream', () => {
  it('renders markdown prose', () => {
    renderMarkdownStream({ props: { text: '**bold**' } })
    expect(screen.getByText('bold', { selector: 'strong' })).toBeInTheDocument()
  })

  it.for([
    'The shot is set to ~81 frames @ 16fps (~5s).',
    'The shot is set to ~81 frames @ 16fps~ (5s).'
  ])('keeps single tildes as text instead of striking out: %s', (text) => {
    const { container } = renderMarkdownStream({ props: { text } })

    expect(
      screen.queryByText(/81 frames/, { selector: 'del' })
    ).not.toBeInTheDocument()
    expect(container).toHaveTextContent(text)
  })

  it('keeps single tildes as text inside a table cell', () => {
    renderMarkdownStream({
      props: { text: '| Length |\n| --- |\n| ~81 frames (~5s) |' }
    })

    expect(
      screen.getByRole('cell', { name: '~81 frames (~5s)' })
    ).toBeInTheDocument()
  })

  it('keeps a code span that follows an earlier single tilde', () => {
    renderMarkdownStream({
      props: { text: 'Takes ~5 min, then open `~/ComfyUI/models`' }
    })

    expect(
      screen.getByText('~/ComfyUI/models', { selector: 'code' })
    ).toBeInTheDocument()
  })

  it('keeps a code span that starts right after a single tilde', () => {
    const { container } = renderMarkdownStream({
      props: { text: 'Use ~`0.5` denoise' }
    })

    expect(screen.getByText('0.5', { selector: 'code' })).toBeInTheDocument()
    expect(container).toHaveTextContent('Use ~0.5 denoise')
  })

  it('keeps a link that follows an earlier single tilde', () => {
    renderMarkdownStream({
      props: { text: 'Takes ~5 min, see [docs](https://example.com/~user)' }
    })

    expect(screen.getByRole('link', { name: 'docs' })).toHaveAttribute(
      'href',
      'https://example.com/~user'
    )
  })

  it('strikes out text wrapped in double tildes', () => {
    renderMarkdownStream({ props: { text: 'Use ~~24fps~~ 16fps' } })

    expect(screen.getByText('24fps', { selector: 'del' })).toBeInTheDocument()
  })

  it('renders empty text without error or content', () => {
    const { container } = renderMarkdownStream({ props: { text: '' } })
    expect(container.textContent).toBe('')
  })

  it('renders the complete asset URL as the link text and target', () => {
    const assetUrl =
      'https://cloud.comfy.org/api/view?filename=ComfyUI_00001_32f6b8c7.png&subfolder=agent%2Foutputs&type=output'
    renderMarkdownStream({
      props: { text: `[${assetUrl}](${assetUrl})` }
    })
    const expectedUrl = assetUrl.replace(
      'https://cloud.comfy.org',
      window.location.origin
    )
    expect(screen.getByRole('link', { name: expectedUrl })).toHaveAttribute(
      'href',
      expectedUrl
    )
  })

  it('preserves a filename label supplied for an asset link', () => {
    const assetUrl =
      'https://cloud.comfy.org/api/view?filename=ComfyUI_00070_.png&type=output'
    renderMarkdownStream({
      props: { text: `[ComfyUI_00070_.png](${assetUrl})` }
    })

    expect(
      screen.getByRole('link', { name: 'ComfyUI_00070_.png' })
    ).toHaveAttribute(
      'href',
      assetUrl.replace('https://cloud.comfy.org', window.location.origin)
    )
  })

  // FE-1326 superseded the FE-1328 list rendering for multiple assets: the
  // DES-530 per-count clickable grid replaces the list of links.
  it('groups multiple asset links into the clickable preview grid', () => {
    const contactUrl = 'https://cloud.comfy.org/api/view?filename=contact.png'
    const fluxUrl = 'https://cloud.comfy.org/api/view?filename=flux.png'
    renderMarkdownStream({
      props: {
        text: [
          `- [${contactUrl}](${contactUrl})`,
          `- [${fluxUrl}](${fluxUrl})`
        ].join('\n')
      }
    })

    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'contact.png' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'flux.png' })).toBeInTheDocument()
  })

  it('keeps asset previews when the message re-renders', () => {
    const assetUrl = 'https://cloud.comfy.org/api/view?filename=a.png'
    const text = `![gen](${assetUrl})`
    const first = renderMarkdownStream({
      props: { text }
    })
    expect(screen.getByRole('img', { name: 'gen' })).toBeInTheDocument()
    first.unmount()

    renderMarkdownStream({ props: { text } })
    expect(screen.getByRole('img', { name: 'gen' })).toBeInTheDocument()
  })

  it('opens the inspect view when a prose image is clicked', async () => {
    const assetUrl = 'https://cloud.comfy.org/api/view?filename=a.png'
    renderMarkdownStream({
      props: { text: `Look at ![gen](${assetUrl}) closely` },
      global: {
        stubs: {
          MediaLightbox: {
            props: ['allGalleryItems', 'activeIndex'],
            template:
              '<div data-testid="lightbox" :data-active="activeIndex" />'
          }
        }
      }
    })

    await userEvent.click(screen.getByRole('img', { name: 'gen' }))

    expect(screen.getByTestId('lightbox').dataset.active).toBe('0')
  })

  it('preserves the asset preview when the response uses markdown image syntax', () => {
    const assetUrl =
      'https://cloud.comfy.org/api/view?filename=ComfyUI_00001_32f6b8c7.png&subfolder=agent%2Foutputs&type=output'
    renderMarkdownStream({
      props: { text: `![Generated asset](${assetUrl})` }
    })

    const image = screen.getByRole('img', { name: 'Generated asset' })
    expect(image).toHaveAttribute(
      'src',
      assetUrl.replace('https://cloud.comfy.org', window.location.origin)
    )
  })

  describe('a panel opened away from the machine running the agent', () => {
    const loopback =
      'http://127.0.0.1:8188/view?filename=ComfyUI_00005_.png&subfolder=&type=output'
    const onPageApi = `${window.location.origin}/api/view?filename=ComfyUI_00005_.png&subfolder=&type=output`

    it('renders a loopback asset image on the page API route', () => {
      renderMarkdownStream({
        props: { text: `![a duck](${loopback})` }
      })
      expect(screen.getByRole('img', { name: 'a duck' })).toHaveAttribute(
        'src',
        onPageApi
      )
    })

    it('renders a loopback image inside prose on the page API route', () => {
      renderMarkdownStream({
        props: { text: `Here it is ![a duck](${loopback}) — enjoy.` }
      })
      expect(screen.getByRole('img', { name: 'a duck' })).toHaveAttribute(
        'src',
        onPageApi
      )
    })

    it('leaves a remote ComfyUI host alone beside a re-homed one', () => {
      const remote = 'http://gpu-box.lan:8188/view?filename=a.png'
      renderMarkdownStream({
        props: {
          text: `Rendered ![gen](${remote}) remotely and ![a duck](${loopback}) here.`
        }
      })
      expect(screen.getByRole('img', { name: 'gen' })).toHaveAttribute(
        'src',
        remote
      )
    })
  })

  it('strips a script tag (XSS guard)', () => {
    const { html } = renderMarkdownStream({
      props: { text: 'hi <script>alert(1)</script> there' }
    })
    expect(html()).not.toContain('<script')
    expect(screen.getByText(/hi/)).toBeInTheDocument()
  })

  it('renders a shortcut as the key the user is bound to, not the one the agent wrote', () => {
    const keybindingStore = useKeybindingStore()
    keybindingStore.addDefaultKeybinding(
      new KeybindingImpl({
        combo: { key: 'b', ctrl: true },
        commandId: 'Comfy.Canvas.ToggleSelectedNodes.Bypass'
      })
    )
    keybindingStore.updateKeybindingOnCommand(
      new KeybindingImpl({
        combo: { key: 'q', alt: true },
        commandId: 'Comfy.Canvas.ToggleSelectedNodes.Bypass'
      })
    )

    renderMarkdownStream({
      props: { text: 'Select it and press Ctrl+B to bypass the node.' }
    })

    expect(screen.getByText('Alt', { selector: 'kbd' })).toBeInTheDocument()
    expect(screen.getByText('Q', { selector: 'kbd' })).toBeInTheDocument()
    expect(screen.queryByText('Ctrl', { selector: 'kbd' })).toBeNull()
  })

  it('keeps a kbd the model wrote itself so the keycap styling applies', () => {
    renderMarkdownStream({
      props: { text: 'Press <kbd>Ctrl</kbd>+<kbd>B</kbd> to bypass.' }
    })
    expect(screen.getByText('Ctrl', { selector: 'kbd' })).toBeInTheDocument()
    expect(screen.getByText('B', { selector: 'kbd' })).toBeInTheDocument()
  })

  it('resolves a shortcut named in a reply that is not in English', () => {
    const keybindingStore = useKeybindingStore()
    keybindingStore.addDefaultKeybinding(
      new KeybindingImpl({
        combo: { key: 'b', ctrl: true },
        commandId: 'Comfy.Canvas.ToggleSelectedNodes.Bypass'
      })
    )
    keybindingStore.updateKeybindingOnCommand(
      new KeybindingImpl({
        combo: { key: 'q', alt: true },
        commandId: 'Comfy.Canvas.ToggleSelectedNodes.Bypass'
      })
    )

    renderMarkdownStream({
      props: { text: '选中节点后按 Ctrl+B 可以旁路它。' }
    })

    expect(screen.getByText('Alt', { selector: 'kbd' })).toBeInTheDocument()
    expect(screen.getByText('Q', { selector: 'kbd' })).toBeInTheDocument()
  })

  it('opens links in a new tab with rel=noopener', () => {
    renderMarkdownStream({ props: { text: '[docs](https://example.com)' } })
    const link = screen.getByRole('link', { name: 'docs' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('drops a javascript: url', () => {
    const { html } = renderMarkdownStream({
      props: { text: '[x](javascript:alert(1))' }
    })
    expect(html()).not.toContain('javascript:')
  })

  it('renders a fenced block as a framed code block with its language and a copy button', () => {
    renderMarkdownStream({
      props: { text: 'before\n```python\nprint("hi")\n```\nafter' }
    })
    expect(screen.getByText('python')).toBeInTheDocument()
    expect(
      screen.getByText('print("hi")', { selector: 'code' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument()
    expect(screen.getByText('before')).toBeInTheDocument()
    expect(screen.getByText('after')).toBeInTheDocument()
  })

  it('handles a 4-backtick fence containing a 3-backtick fence', () => {
    renderMarkdownStream({
      props: { text: '````md\n```js\ncode\n```\n````' }
    })
    expect(screen.getByText(/```js/, { selector: 'code' })).toBeInTheDocument()
    expect(screen.getByText('md')).toBeInTheDocument()
  })

  it('leaves an inline triple-backtick span mid-sentence as prose', () => {
    renderMarkdownStream({
      props: { text: 'use ```npm i``` to install' }
    })
    expect(screen.getByText('npm i', { selector: 'code' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull()
  })

  it('keeps a 4-space-indented block as prose-rendered code, not a framed block', () => {
    renderMarkdownStream({
      props: { text: 'steps:\n\n    npm install\n\ndone' }
    })
    expect(
      screen.getByText('npm install', { selector: 'code' })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull()
  })

  it('labels a fence by the first word of its info string', () => {
    renderMarkdownStream({
      props: { text: '```python title=x\nprint("hi")\n```' }
    })
    expect(screen.getByText('python')).toBeInTheDocument()
    expect(screen.queryByText(/title=x/)).not.toBeInTheDocument()
  })

  it('labels a bare fence with no language as text', () => {
    renderMarkdownStream({
      props: { text: '```\nplain body\n```' }
    })
    expect(screen.getByText('text')).toBeInTheDocument()
    expect(
      screen.getByText('plain body', { selector: 'code' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument()
  })
})
