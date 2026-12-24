import { askScenarios } from './ask'
import { changeScenarios } from './change'
import { connectionScenarios } from './connection'
import { copyScenarios } from './copy'
import { fixErrors, fixWhileAway } from './fixErrors'
import type { Scenario } from './types'

/** Every scenario, in the order of the picker. */
export const scenarios: Scenario[] = [
  fixErrors,
  fixWhileAway,
  ...askScenarios,
  ...changeScenarios,
  ...copyScenarios,
  ...connectionScenarios,
]
