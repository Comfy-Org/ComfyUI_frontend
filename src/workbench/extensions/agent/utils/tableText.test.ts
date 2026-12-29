import { describe, expect, it } from 'vitest'

import { tablesToTsv } from './tableText'

function table(html: string): HTMLTableElement {
  const host = document.createElement('div')
  host.innerHTML = `<table>${html}</table>`
  return host.querySelector('table')!
}

describe('tablesToTsv', () => {
  it('joins cells with tabs and rows with newlines', () => {
    expect(
      tablesToTsv([
        table(
          '<thead><tr><th>Model</th><th>Size</th></tr></thead><tbody><tr><td>Krea</td><td>1024×1024</td></tr></tbody>',
        ),
      ]),
    ).toBe('Model\tSize\nKrea\t1024×1024')
  })

  it('flattens whitespace inside cells so each row stays on one line', () => {
    expect(
      tablesToTsv([table('<tr><td>a\n\tb</td><td> <code>c</code> </td></tr>')]),
    ).toBe('a b\tc')
  })

  it('keeps a space where a cell has a line break', () => {
    expect(tablesToTsv([table('<tr><td>first<br>second</td></tr>')])).toBe(
      'first second',
    )
  })

  it('separates several tables with a blank line', () => {
    expect(
      tablesToTsv([table('<tr><td>1</td></tr>'), table('<tr><td>2</td></tr>')]),
    ).toBe('1\n\n2')
  })
})
