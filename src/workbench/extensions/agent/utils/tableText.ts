function cellText(cell: HTMLTableCellElement): string {
  const copy = cell.cloneNode(true)
  if (!(copy instanceof HTMLElement)) return ''
  for (const lineBreak of copy.querySelectorAll('br')) {
    lineBreak.replaceWith(' ')
  }
  return copy.textContent.replace(/\s+/g, ' ').trim()
}

/**
 * Tab-separated text for rendered tables: one line per row, a blank line
 * between tables. Pastes into spreadsheets as cells and reads as plain text.
 */
export function tablesToTsv(tables: Iterable<HTMLTableElement>): string {
  return Array.from(tables, (table) =>
    Array.from(table.rows, (row) =>
      Array.from(row.cells, cellText).join('\t'),
    ).join('\n'),
  ).join('\n\n')
}
