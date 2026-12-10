import type {
  ElapsedMs,
  ProbeOutcome,
  ProbeTarget
} from '@e2e/reporters/nodes2Acceptance/layout'

/** Runs one survey phase and adds its time to `elapsedMs`, even if it throws. */
export async function timed<T>(
  elapsedMs: ElapsedMs | undefined,
  phase: keyof ElapsedMs,
  run: () => Promise<T>
): Promise<T> {
  const started = performance.now()
  try {
    return await run()
  } finally {
    if (elapsedMs) elapsedMs[phase] += performance.now() - started
  }
}

/**
 * Probes each target in turn. A probe that throws becomes an unavailable
 * outcome, and its error joins `errors` when it happens, in order with the
 * page errors collected into the same list.
 */
export async function probeEachTarget(
  targets: ProbeTarget[],
  errors: string[],
  probe: (target: ProbeTarget, index: number) => Promise<ProbeOutcome>
): Promise<ProbeOutcome[]> {
  const probes: ProbeOutcome[] = []
  for (const [index, target] of targets.entries()) {
    try {
      probes.push(await probe(target, index))
    } catch (error) {
      const reason = String(error)
      errors.push(reason)
      probes.push({
        ...target,
        changed: [],
        popup: false,
        pixels: 0,
        unavailable: reason
      })
    }
  }
  return probes
}
