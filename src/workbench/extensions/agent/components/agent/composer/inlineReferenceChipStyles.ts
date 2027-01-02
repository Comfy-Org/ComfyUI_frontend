import { buttonVariants } from '@comfyorg/design-system/button.variants'
import {
  tagRemoveButtonVariants,
  tagVariants,
} from '@comfyorg/design-system/tag.variants'
import { cn } from '@comfyorg/tailwind-utils'

export const inlineReferenceNodeViewClass =
  'inline-flex rounded-sm align-top ring-offset-background data-[selected=true]:ring-2 data-[selected=true]:ring-foreground data-[selected=true]:ring-offset-1 [&.ProseMirror-selectednode]:ring-2 [&.ProseMirror-selectednode]:ring-foreground [&.ProseMirror-selectednode]:ring-offset-1'
export const inlineReferenceChipClass = cn(
  tagVariants({ interactive: true, removable: true }),
  'group/inline-reference h-5 px-1 py-0.5 align-top whitespace-nowrap',
)
export const inlineReferenceRemoveAnchorClass =
  'relative -mr-1 inline-block h-5 w-0 align-middle'
export const inlineReferenceRemoveButtonClass = cn(
  buttonVariants({ variant: 'textonly', size: 'icon-sm' }),
  tagRemoveButtonVariants(),
  'pointer-events-none absolute -top-2 -right-2 z-10 flex size-5 rounded-full opacity-0 transition-opacity group-focus-within/inline-reference:pointer-events-auto group-focus-within/inline-reference:opacity-100 group-hover/inline-reference:pointer-events-auto group-hover/inline-reference:opacity-100 touch:pointer-events-auto touch:opacity-100',
)
export const inlineReferenceRemoveBadgeClass =
  'flex size-3 items-center justify-center rounded-full bg-background ring-1 ring-border hover:bg-accent'
