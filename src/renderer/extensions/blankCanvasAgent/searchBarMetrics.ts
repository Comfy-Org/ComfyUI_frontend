/**
 * Version B's search bar and composer share one box, so their first lines
 * must sit at the same place. Both values come from the same height.
 */
export const SEARCH_BAR_HEIGHT = 'h-12'

/**
 * Top padding that centres one line in a {@link SEARCH_BAR_HEIGHT} row:
 * (bar height − line height) / 2, so the composer's first line lands where
 * the search input's text is.
 */
export const SEARCH_BAR_FIRST_LINE_INSET = 'pt-[calc((--spacing(12)-1lh)/2)]'
