import type { RunRow } from './queueStatusTypes'

/** The run as spoken: its title, plus the number that tells repeats apart. */
export function runName(
  { title, runNumber }: RunRow,
  t: (key: string, named: { number: number }) => string,
): string {
  return runNumber
    ? `${title}, ${t('queueStatus.repeatedRun', { number: runNumber })}`
    : title
}
