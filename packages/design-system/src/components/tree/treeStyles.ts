export const treeItemClass =
  'group/tree-node flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-sm py-(--tree-item-padding,--spacing(2)) pr-2 text-sm text-foreground outline-none select-none hover:bg-accent focus-visible:bg-accent data-selected:bg-muted max-sm:gap-1.5 max-sm:pr-1'

export function treeItemIndent(level: number) {
  const depth = Math.max(0, level - 1)
  const min = depth * 12
  const fluid = depth * 3.75
  const max = depth * 24
  return {
    paddingLeft: `calc(8px + clamp(${min}px, ${fluid}vw, ${max}px))`,
  }
}
