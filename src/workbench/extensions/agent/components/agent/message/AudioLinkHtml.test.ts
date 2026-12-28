import { render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'

import { i18n } from '@/i18n'

import AudioLinkHtml from './AudioLinkHtml.vue'

const FIRST =
  '<p><a href="/api/view?filename=voice_00001.flac&amp;type=output">play</a></p>'
const SECOND =
  '<p><a href="/api/view?filename=voice_00002.flac&amp;type=output">play</a></p>'

function renderLinks(html: string) {
  return render(AudioLinkHtml, {
    props: { html },
    global: { plugins: [i18n] },
  })
}

async function flushRestore(): Promise<void> {
  // The watcher waits for the HTML patch, rescans, then waits for Teleport.
  for (let i = 0; i < 4; i++) await nextTick()
}

describe('AudioLinkHtml focus across HTML updates', () => {
  it('returns focus to the same play button after the reply grows', async () => {
    const { rerender, unmount } = renderLinks(FIRST)
    const button = await screen.findByRole('button', {
      name: 'Play voice_00001.flac',
    })
    button.focus()
    expect(button).toHaveFocus()

    await rerender({ html: FIRST + SECOND })
    await flushRestore()

    await screen.findByRole('button', { name: 'Play voice_00002.flac' })
    expect(screen.getByRole('button', { name: 'Play voice_00001.flac' })).toBe(
      button,
    )
    await waitFor(() => expect(button).toHaveFocus())
    unmount()
  })

  it('leaves focus where the user moved it during the update', async () => {
    const outside = document.createElement('input')
    outside.setAttribute('aria-label', 'Message')
    document.body.append(outside)
    const { rerender, unmount } = renderLinks(FIRST)
    const button = await screen.findByRole('button', {
      name: 'Play voice_00001.flac',
    })
    button.focus()

    const update = rerender({ html: FIRST + SECOND })
    // The watcher has captured the play button; the user moves on before
    // the players are re-attached.
    await nextTick()
    outside.focus()
    await update
    await flushRestore()

    await screen.findByRole('button', { name: 'Play voice_00002.flac' })
    expect(outside).toHaveFocus()
    expect(button).not.toHaveFocus()
    unmount()
    outside.remove()
  })

  it('does not take focus when no play button had it', async () => {
    const outside = document.createElement('input')
    document.body.append(outside)
    const { rerender, unmount } = renderLinks(FIRST)
    await screen.findByRole('button', { name: 'Play voice_00001.flac' })
    outside.focus()

    await rerender({ html: FIRST + SECOND })
    await flushRestore()

    await screen.findByRole('button', { name: 'Play voice_00002.flac' })
    expect(outside).toHaveFocus()
    unmount()
    outside.remove()
  })
})
