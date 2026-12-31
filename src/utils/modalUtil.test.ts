import { describe, expect, it } from 'vitest'

import { isModalOpen, openModalSource } from './modalUtil'

function disableCheckVisibility(element: Element): void {
  Object.defineProperty(element, 'checkVisibility', { value: undefined })
}

describe('isModalOpen', () => {
  it('detects a visible dialog when checkVisibility is unavailable', () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>'
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(true)
  })

  it('ignores a dialog hidden by an ancestor when checkVisibility is unavailable', () => {
    document.body.innerHTML = `
      <div style="display: none">
        <div role="dialog" aria-modal="true"></div>
      </div>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(false)
  })

  it('ignores a dialog with hidden visibility when checkVisibility is unavailable', () => {
    document.body.innerHTML = `
      <div role="dialog" aria-modal="true" style="visibility: hidden"></div>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(false)
  })

  it('detects a visible dialog that overrides an ancestor hidden visibility', () => {
    document.body.innerHTML = `
      <div style="visibility: hidden">
        <div role="dialog" aria-modal="true" style="visibility: visible"></div>
      </div>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(true)
  })

  it.for([
    {
      name: 'itself',
      markup:
        '<div role="dialog" aria-modal="true" style="content-visibility: hidden"></div>',
    },
    {
      name: 'an ancestor',
      markup:
        '<div style="content-visibility: hidden"><div role="dialog" aria-modal="true"></div></div>',
    },
  ])('ignores a dialog hidden by content-visibility on $name', ({ markup }) => {
    document.body.innerHTML = markup
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(false)
  })

  it('ignores a dialog whose own display is contents', () => {
    document.body.innerHTML = `
      <div role="dialog" aria-modal="true" style="display: contents"></div>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(false)
  })

  it('detects a dialog below a display contents ancestor', () => {
    document.body.innerHTML = `
      <div style="display: contents">
        <div role="dialog" aria-modal="true"></div>
      </div>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(true)
  })

  it('ignores a dialog inside closed details content', () => {
    document.body.innerHTML = `
      <details>
        <summary>Advanced</summary>
        <div role="dialog" aria-modal="true"></div>
      </details>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(false)
  })

  it('detects a dialog inside the summary of closed details', () => {
    document.body.innerHTML = `
      <details>
        <summary><div role="dialog" aria-modal="true"></div></summary>
      </details>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(true)
  })

  it('detects a dialog inside open details content', () => {
    document.body.innerHTML = `
      <details open>
        <summary>Advanced</summary>
        <div role="dialog" aria-modal="true"></div>
      </details>
    `
    const dialog = document.querySelector('[role="dialog"]')!
    disableCheckVisibility(dialog)

    expect(isModalOpen(0)).toBe(true)
  })

  it('leaves out the dialog it is told to skip, and still sees another one', () => {
    document.body.innerHTML = `
      <div role="dialog" aria-modal="true" data-state="open" id="closing"></div>
      <div role="dialog" aria-modal="true" data-state="open" id="other"></div>`
    const closing = document.getElementById('closing')!
    const other = document.getElementById('other')!
    disableCheckVisibility(closing)
    disableCheckVisibility(other)

    expect(isModalOpen(0, closing)).toBe(true)
    other.remove()
    expect(isModalOpen(0, closing)).toBe(false)
  })
})

describe('openModalSource', () => {
  it.for([
    {
      markup: '<div role="dialog" aria-modal="true"></div>',
      source: 'aria_modal',
    },
    {
      markup: '<div role="dialog" data-state="open"></div>',
      source: 'reka_dialog',
    },
    { markup: '<dialog open></dialog>', source: 'native_dialog' },
    { markup: '<div class="comfy-modal"></div>', source: 'legacy_modal' },
    { markup: '', source: null },
  ])('reports $source for "$markup"', ({ markup, source }) => {
    document.body.innerHTML = markup

    expect(openModalSource(0)).toBe(source)
  })

  it('reports a managed dialog before any DOM modal', () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>'

    expect(openModalSource(1)).toBe('managed_dialog')
  })
})
