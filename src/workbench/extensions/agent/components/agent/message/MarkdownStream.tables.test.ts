import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { i18n } from '@/i18n'

import MarkdownStream from './MarkdownStream.vue'

const TABLE = [
  'Here are the files:',
  '',
  '| Model | Saved file | Size |',
  '| --- | --- | --- |',
  '| Krea | logo_krea | 1024×1024 |',
  '| MOSS | logo_moss | 1280×720 |',
  '',
  'Run the keyframe stage first.',
].join('\n')

function setTableOverflow(overflowing: boolean) {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      return overflowing &&
        this.classList.contains('agent-markdown-table-scroll')
        ? 600
        : 0
    },
  )
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
    overflowing ? 300 : 0,
  )
}

function renderReply(text = TABLE) {
  return render(MarkdownStream, {
    props: { text },
    global: { plugins: [i18n] },
  })
}

describe('MarkdownStream wide tables', () => {
  it('offers no table actions while the table fits', async () => {
    setTableOverflow(false)
    renderReply()
    await screen.findByRole('table')
    expect(screen.queryByRole('button', { name: 'Expand table' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy table' })).toBeNull()
  })

  it('keeps the in-box scroll and adds Copy and Expand once the table overflows', async () => {
    setTableOverflow(true)
    renderReply()
    expect(
      await screen.findByRole('button', { name: 'Expand table' }),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Copy table' })).toBeVisible()
    expect(
      screen.getByRole('region', { name: 'Scrollable table' }),
    ).toContainElement(screen.getByRole('table'))
    expect(screen.getByText('Run the keyframe stage first.')).toBeVisible()
  })

  it('copies the table as tab-separated rows', async () => {
    setTableOverflow(true)
    const user = userEvent.setup()
    renderReply()
    await user.click(await screen.findByRole('button', { name: 'Copy table' }))
    expect(await navigator.clipboard.readText()).toBe(
      'Model\tSaved file\tSize\nKrea\tlogo_krea\t1024×1024\nMOSS\tlogo_moss\t1280×720',
    )
    expect(
      screen.getByRole('button', { name: 'Copy table' }),
    ).toHaveTextContent('Copied!')
  })

  it('expands the full table in a dialog that closes with Escape', async () => {
    setTableOverflow(true)
    const user = userEvent.setup()
    renderReply()
    await user.click(
      await screen.findByRole('button', { name: 'Expand table' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Table' })
    expect(
      within(dialog).getByRole('cell', { name: '1280×720' }),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Copy table' }),
    ).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Expand table' })).toHaveFocus()
  })

  it('does not claim success when both clipboard paths fail', async () => {
    setTableOverflow(true)
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('denied'),
    )
    const execCommand = vi.fn(() => false)
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execCommand,
    })
    onTestFinished(() => {
      Reflect.deleteProperty(document, 'execCommand')
    })
    renderReply()
    const copyButton = await screen.findByRole('button', { name: 'Copy table' })
    await user.click(copyButton)
    await waitFor(() => expect(execCommand).toHaveBeenCalledWith('copy'))
    expect(copyButton).toHaveTextContent('Copy')
    expect(copyButton).not.toHaveTextContent('Copied!')
  })

  it('closes the expanded table with the close button', async () => {
    setTableOverflow(true)
    const user = userEvent.setup()
    renderReply()
    await user.click(
      await screen.findByRole('button', { name: 'Expand table' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Table' })
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Expand table' })).toHaveFocus()
  })
})
