import type { VariantProps } from 'cva'
import { cva } from 'cva'

export const noticeVariants = cva({
  base: 'relative flex w-full items-start gap-2 overflow-hidden rounded-lg bg-background p-4 text-sm text-foreground ring-1 ring-border/50 before:absolute before:inset-y-0 before:left-0 before:w-1',
  variants: {
    band: {
      info: 'before:bg-primary',
      warning: 'before:bg-warning',
      muted: 'before:bg-muted',
    },
  },
  defaultVariants: { band: 'info' },
})

export const noticeIconVariants = cva({
  base: 'flex size-5 shrink-0 items-center justify-center [&>i]:size-5',
  variants: {
    band: {
      info: 'text-primary',
      warning: 'text-warning',
      muted: 'text-muted-foreground',
    },
  },
  defaultVariants: { band: 'info' },
})

export type NoticeVariants = VariantProps<typeof noticeVariants>
