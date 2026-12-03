import { cn } from '@comfyorg/tailwind-utils'

/** The popover that holds search results. Version B squares it to match its search box. */
export function resultsMenuClass(square: boolean): string {
  return cn(
    'absolute inset-x-0 top-full z-10 mt-1.5 flex max-h-112 flex-col border border-border bg-popover p-1 text-left shadow-lg',
    square ? 'rounded-lg' : 'rounded-xl'
  )
}

/** The layout every row in the start-screen results menu shares, buttons and status rows alike. */
export const resultRowClass =
  'flex h-auto w-full items-center justify-start gap-3 rounded-lg py-1.5 pr-2 pl-1.5 text-left text-sm font-normal whitespace-normal'

/**
 * The box that holds a row's thumbnail or icon: plain rows get a bare icon box.
 * The tile is bg-foreground/10 so it stays a step apart from the row at rest,
 * hovered and active, in light and dark. It tints the foreground, like the
 * row states, so it reads over any surface. Version B's rows default to
 * bg-secondary instead, set in useRowStates (prototype/rowStates.ts).
 */
export function resultRowLeadingClass(plain: boolean): string {
  return cn(
    'flex shrink-0 items-center justify-center overflow-hidden rounded-md text-muted-foreground',
    plain ? 'size-6' : 'size-9 bg-foreground/10'
  )
}
