import type { Des1270Options } from '@/workbench/extensions/agent/proto/des1270'

const COMPOSER_KEYS: (keyof Des1270Options)[] = [
  'toolbarFill',
  'composerOpens',
  'composerNodes',
  'examplePrompts',
  'actionPrompts',
  'nodeMenuAsk'
]

/** Options that can't change anything with the others set as they are. Their stored values stay. */
export function inapplicable(
  current: Des1270Options
): Set<keyof Des1270Options> {
  const hidden = new Set<keyof Des1270Options>()
  if (current.reveal === 'off') COMPOSER_KEYS.forEach((key) => hidden.add(key))
  if (current.reveal === 'hover') hidden.add('toolbarFill')
  if (current.sendTo === 'panelChat') {
    hidden.add('actionPrompts')
    hidden.add('cardComposer')
    hidden.add('threadSurface')
  }
  if (current.canvasPins === 'off') {
    hidden.add('pinStyle')
    hidden.add('pinsControl')
  }
  return hidden
}
