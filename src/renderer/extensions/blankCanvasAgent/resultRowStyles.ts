import { cn } from '@comfyorg/tailwind-utils'

/** The layout every row in the start-screen results menu shares, buttons and status rows alike. */
export const resultRowClass =
  'flex h-auto w-full items-center justify-start gap-3 rounded-lg py-1.5 pr-2 pl-1.5 text-left text-sm font-normal whitespace-normal'

/** The box that holds a row's thumbnail or icon: plain rows get a bare icon box. */
export function resultRowLeadingClass(plain: boolean): string {
  return cn(
    'flex shrink-0 items-center justify-center overflow-hidden rounded-md text-muted-foreground',
    plain
      ? 'size-6'
      : 'size-9 bg-accent/60 ring-1 ring-border ring-inset group-hover/row:bg-accent group-data-active/row:bg-accent'
  )
}
