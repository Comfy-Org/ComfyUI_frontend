import { cn } from '@comfyorg/tailwind-utils'

export const WidgetInputBaseClass = cn([
  'not-disabled:bg-input',
  'not-disabled:text-foreground',
  '[[readonly]]:bg-input/50',
  'border-none',
  'rounded-md',
])
