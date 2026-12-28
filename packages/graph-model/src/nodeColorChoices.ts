import type { ColorOption } from './interfaces'

/** The name of the choice that clears an item's color. */
export const NO_NODE_COLOR = 'noColor'

/** A named palette color, or the no-color choice whose option is null. */
export interface NodeColorChoice {
  name: string
  option: ColorOption | null
}

type NodeColorPalette = Readonly<Record<string, ColorOption>>

/** The palette's colors in palette order, led by the no-color choice. */
export function nodeColorChoices(palette: NodeColorPalette): NodeColorChoice[] {
  return [
    { name: NO_NODE_COLOR, option: null },
    ...Object.entries(palette).map(([name, option]) => ({ name, option })),
  ]
}

/** The choice name for an item's current color; colors outside the palette read as no color. */
export function nodeColorChoiceName(
  palette: NodeColorPalette,
  option: ColorOption | null,
): string {
  return (
    Object.entries(palette).find(([, entry]) => entry === option)?.[0] ??
    NO_NODE_COLOR
  )
}
