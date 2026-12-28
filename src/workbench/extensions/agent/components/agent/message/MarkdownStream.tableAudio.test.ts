import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'

import AudioLinkHtml from './AudioLinkHtml.vue'
import MarkdownStream from './MarkdownStream.vue'

const TAKES = [
  'Here are the takes:',
  '',
  '| # | Delivery | Link |',
  '| --- | --- | --- |',
  '| 1 | Calm | [play](/api/view?filename=voice_00001.flac&type=output) |',
  '| 2 | Excited | [play](/api/view?filename=voice_00002.flac&type=output) |',
  '| 3 | Notes | [docs](https://example.com/guide) |',
].join('\n')

function renderReply(text = TAKES) {
  return render(MarkdownStream, {
    props: { text },
    global: { plugins: [i18n] },
  })
}

describe('MarkdownStream audio links in tables', () => {
  let playing: HTMLMediaElement[]

  beforeEach(() => {
    playing = []
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(
      function (this: HTMLMediaElement) {
        return !playing.includes(this)
      },
    )
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
      async function (this: HTMLMediaElement) {
        playing.push(this)
        this.dispatchEvent(new Event('play'))
      },
    )
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      playing = playing.filter((el) => el !== this)
      this.dispatchEvent(new Event('pause'))
    })
  })

  it('puts a play button in front of each audio link and keeps the link', async () => {
    renderReply()
    const table = await screen.findByRole('table')
    expect(
      await within(table).findByRole('button', {
        name: 'Play voice_00001.flac',
      }),
    ).toBeVisible()
    expect(
      within(table).getByRole('button', { name: 'Play voice_00002.flac' }),
    ).toBeVisible()
    expect(within(table).getAllByRole('link', { name: 'play' })).toHaveLength(2)
    expect(within(table).queryByRole('button', { name: /docs/ })).toBeNull()
  })

  it('plays one take at a time', async () => {
    const user = userEvent.setup()
    renderReply()
    const table = await screen.findByRole('table')
    await user.click(
      await within(table).findByRole('button', {
        name: 'Play voice_00001.flac',
      }),
    )
    await waitFor(() =>
      expect(
        within(table).getByRole('button', { name: 'Pause voice_00001.flac' }),
      ).toBeVisible(),
    )
    await user.click(
      within(table).getByRole('button', { name: 'Play voice_00002.flac' }),
    )
    await waitFor(() =>
      expect(
        within(table).getByRole('button', { name: 'Play voice_00001.flac' }),
      ).toBeVisible(),
    )
    expect(
      within(table).getByRole('button', { name: 'Pause voice_00002.flac' }),
    ).toBeVisible()
    expect(playing).toHaveLength(1)
  })

  it('labels the button with the raw file name', async () => {
    renderReply(
      [
        '| Link |',
        '| --- |',
        "| [play](/api/view?filename=it's%20%3Cmine%3E.flac&type=output) |",
      ].join('\n'),
    )
    expect(
      await screen.findByRole('button', { name: "Play it's <mine>.flac" }),
    ).toBeVisible()
  })

  it('stops the playing take when the reply unmounts', async () => {
    const user = userEvent.setup()
    const { unmount } = renderReply()
    const table = await screen.findByRole('table')
    await user.click(
      await within(table).findByRole('button', {
        name: 'Play voice_00001.flac',
      }),
    )
    await waitFor(() => expect(playing).toHaveLength(1))
    unmount()
    expect(playing).toHaveLength(0)
  })

  it('re-attaches play buttons when the streamed table grows', async () => {
    const { rerender } = renderReply(TAKES.split('\n').slice(0, 5).join('\n'))
    const table = await screen.findByRole('table')
    await within(table).findByRole('button', { name: 'Play voice_00001.flac' })
    await rerender({ text: TAKES })
    const grown = await screen.findByRole('table')
    expect(
      await within(grown).findByRole('button', {
        name: 'Play voice_00002.flac',
      }),
    ).toBeVisible()
    expect(
      within(grown).getAllByRole('button', { name: 'Play voice_00001.flac' }),
    ).toHaveLength(1)
  })
  it('keeps focus on a play button across back-to-back streamed updates', async () => {
    const { rerender } = renderReply()
    const table = await screen.findByRole('table')
    const button = await within(table).findByRole('button', {
      name: 'Play voice_00001.flac',
    })
    button.focus()
    expect(button).toHaveFocus()
    const row = (n: number) =>
      `\n| ${n} | Soft | [play](/api/view?filename=voice_0000${n}.flac&type=output) |`
    await rerender({ text: TAKES + row(4) })
    await rerender({ text: TAKES + row(4) + row(5) })
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Play voice_00001.flac' }),
      ).toHaveFocus(),
    )
  })

  // FRONT-5460: a dialog focus trap moves focus to its container, not the body.
  it('takes focus back from a focus trap that caught the replaced button', async () => {
    const trapRoot = document.body.appendChild(document.createElement('div'))
    trapRoot.tabIndex = -1
    const { rerender } = render(MarkdownStream, {
      props: { text: TAKES },
      global: { plugins: [i18n] },
      container: trapRoot,
    })
    const trap = new MutationObserver(() => {
      if (!trapRoot.matches(':focus-within')) trapRoot.focus()
    })
    trap.observe(trapRoot, { childList: true, subtree: true })
    const table = await screen.findByRole('table')
    const button = await within(table).findByRole('button', {
      name: 'Play voice_00001.flac',
    })
    button.focus()
    const row = (n: number) =>
      `\n| ${n} | Soft | [play](/api/view?filename=voice_0000${n}.flac&type=output) |`
    await rerender({ text: TAKES + row(4) })
    await rerender({ text: TAKES + row(4) + row(5) })
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Play voice_00001.flac' }),
      ).toHaveFocus(),
    )
    trap.disconnect()
  })
})

it('keeps reply content marked with the audio slot attribute', async () => {
  const html = '<span data-agent-audio-slot>Take notes</span>'
  const { rerender } = render(AudioLinkHtml, { props: { html } })
  expect(screen.getByText('Take notes')).toBeVisible()
  await rerender({ html: html + '<b>Updated</b>' })
  expect(screen.getByText('Take notes')).toBeVisible()
})
