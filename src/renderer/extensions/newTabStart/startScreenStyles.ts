/** The column the chips, search bar and Recent list share, so their edges line up. */
export const START_SCREEN_COLUMN = 'max-w-xl'

/** Where the search text starts, past the leading icon. */
export const SEARCH_TEXT_INSET = 'pl-10'

/** The composer's inset, so its first line sits where the search text was: 40px in and 14px down, less the editor's own 12px padding. */
export const COMPOSER_TEXT_INSET = 'pl-7 pt-0.5'

/** The composer's inset once it has content and the leading icon is gone. */
export const COMPOSER_TEXT_INSET_FILLED = 'pt-0.5'

/** Group labels in the search results menu, matching the design system's MenuLabel. */
export const MENU_GROUP_LABEL = 'm-0 text-xs font-normal text-muted-foreground'

/** Takes clicks over the canvas, except while something is dragged over the page so the drop reaches the canvas. */
export const START_SCREEN_INTERACTIVE =
  'pointer-events-auto group-data-dragging/screen:pointer-events-none'

/** Section labels on the start screen: sentence case, muted. */
export const SECTION_LABEL = 'm-0 text-sm font-normal text-muted-foreground'
