import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { TelemetryEventName } from '@comfyorg/telemetry/types'

const ADR = 'docs/adr/TELEMETRY-EVENTS-0079-posthog-event-naming.md'
const BASELINE = 'packages/telemetry/event-names.baseline.json'
const LABEL = 'posthog-event-change'

const NAME = /^([a-z][a-z0-9]*(?:_[a-z0-9]+)*):[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/
const POSTHOG_OWNED = /^(?:\$|survey (?:shown|sent|dismissed)$)/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const PAST_PARTICIPLES_WITHOUT_ED = new Set([
  'begun',
  'bought',
  'bound',
  'broken',
  'brought',
  'built',
  'chosen',
  'done',
  'drawn',
  'found',
  'frozen',
  'given',
  'gone',
  'held',
  'hidden',
  'kept',
  'known',
  'left',
  'lost',
  'made',
  'overwritten',
  'paid',
  'put',
  'read',
  'reset',
  'run',
  'seen',
  'sent',
  'set',
  'shown',
  'sold',
  'split',
  'spent',
  'taken',
  'thrown',
  'told',
  'undone',
  'withdrawn',
  'won',
  'written',
])
const PRESENT_TENSE_ENDING_IN_ED = new Set([
  'bleed',
  'breed',
  'embed',
  'exceed',
  'feed',
  'need',
  'proceed',
  'seed',
  'shred',
  'speed',
  'succeed',
])
const PARTICLES = new Set([
  'away',
  'back',
  'down',
  'in',
  'off',
  'on',
  'out',
  'up',
])

type NamingRules = {
  requirePastTense: boolean
  domains: string[] | null
}

type Exception = { owner: string; sunset: string; reason: string }

/** `events` maps `Source.KEY` to name; `exceptions` lists frozen off-pattern names. */
export type Baseline = {
  rules: NamingRules
  events: Record<string, string>
  exceptions: Record<string, Exception>
}

type Registry = Record<string, string>

const own = Object.hasOwn

/** Names billing-web builds as `billing.${operation}.${stage}`, which no runtime constant lists. */
export const BILLING_WEB_TEMPLATE_EVENTS = {
  webEntryReceived: 'billing.web_entry.received',
  webEntryRejected: 'billing.web_entry.rejected',
  webEntryBounced: 'billing.web_entry.bounced',
  webReturnClicked: 'billing.web_return.clicked',
  webSessionSigninRequired: 'billing.web_session.signin_required',
  webSessionEstablished: 'billing.web_session.established',
  webSessionFailed: 'billing.web_session.failed',
} as const satisfies Record<string, TelemetryEventName>

export async function loadRegistrySources() {
  const [{ TelemetryEvents }, billing, session] = await Promise.all([
    import('@comfyorg/telemetry/types'),
    import('@comfyorg/account-core/billing'),
    import('@comfyorg/account-core/telemetry'),
  ])
  return {
    TelemetryEvents,
    CHECKOUT_JOURNEY_EVENT_NAME_BY_PHASE:
      billing.CHECKOUT_JOURNEY_EVENT_NAME_BY_PHASE,
    SESSION_TELEMETRY_EVENT: session.SESSION_TELEMETRY_EVENT,
    BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT:
      session.BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT,
    BILLING_WEB_TEMPLATE_EVENTS,
  }
}

/** Every event name the app can send, keyed `Source.KEY`. */
export async function loadRegistry(): Promise<Registry> {
  const sources = await loadRegistrySources()
  return Object.fromEntries(
    Object.entries(sources).flatMap(([source, names]) =>
      Object.entries(names).map(([key, name]) => [`${source}.${key}`, name]),
    ),
  )
}

export function readBaseline(path = BASELINE): Baseline {
  return JSON.parse(readFileSync(path, 'utf8')) as Baseline
}

export function checkEventName(name: string, rules: NamingRules): string[] {
  const match = NAME.exec(name)
  if (!match) return [`${name}: must match domain:object_verb in snake_case`]
  const problems: string[] = []
  const [, domain] = match
  if (rules.domains && !rules.domains.includes(domain))
    problems.push(
      `${name}: domain "${domain}" is not one of ${rules.domains.join(', ')}`,
    )
  if (rules.requirePastTense && !isPastTense(finalVerb(name)))
    problems.push(`${name}: verb must be past tense`)
  return problems
}

function finalVerb(name: string): string {
  const words = name.slice(name.indexOf(':') + 1).split('_')
  const last = words.at(-1) ?? ''
  return PARTICLES.has(last) && words.length > 2 ? (words.at(-2) ?? '') : last
}

function isPastTense(verb: string): boolean {
  if (PAST_PARTICIPLES_WITHOUT_ED.has(verb)) return true
  return verb.endsWith('ed') && !PRESENT_TENSE_ENDING_IN_ED.has(verb)
}

function isCalendarDate(value: string): boolean {
  if (!DATE.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

function checkExceptions(baseline: Baseline): string[] {
  const frozen = new Set(Object.values(baseline.events))
  return Object.entries(baseline.exceptions).flatMap(([name, exception]) => {
    if (!frozen.has(name))
      return [`${name}: exception for a name that is not in the baseline`]
    const complete =
      exception.owner && exception.reason && isCalendarDate(exception.sunset)
    return complete
      ? []
      : [`${name}: exception needs an owner, a reason and a YYYY-MM-DD sunset`]
  })
}

export function checkRegistry(
  registry: Registry,
  baseline: Baseline,
): string[] {
  const problems: string[] = []
  for (const [key, name] of Object.entries(registry))
    if (!own(baseline.events, key))
      problems.push(`${key}: not in ${BASELINE}; add "${key}": "${name}"`)
    else if (baseline.events[key] !== name)
      problems.push(
        `${key}: the registry and ${BASELINE} disagree; renaming a live event needs the ${LABEL} label`,
      )
  for (const key of Object.keys(baseline.events))
    if (!own(registry, key))
      problems.push(
        `${key}: in ${BASELINE} but no longer in the registry; removing a live event needs the ${LABEL} label`,
      )
  const names = new Set(Object.values(registry))
  for (const name of names)
    if (!POSTHOG_OWNED.test(name) && !own(baseline.exceptions, name))
      problems.push(
        ...checkEventName(name, baseline.rules).map(
          (problem) => `${problem} (see ${ADR})`,
        ),
      )
  return [...problems, ...checkExceptions(baseline)]
}

export function expiredExceptions(baseline: Baseline, today: string): string[] {
  return Object.entries(baseline.exceptions)
    .filter(([, exception]) => exception.sunset < today)
    .map(
      ([name, exception]) =>
        `${name}: exception passed its ${exception.sunset} sunset; ${exception.owner} should migrate it or extend the date`,
    )
}

/** Changes between two baselines that need the `posthog-event-change` label. */
export function compareBaselines(base: Baseline, head: Baseline): string[] {
  const changes = Object.entries(base.events).flatMap(([key, name]) => {
    if (!own(head.events, key)) return [`removed ${key} (${name})`]
    const next = head.events[key]
    return next === name ? [] : [`renamed ${key} from ${name} to ${next}`]
  })
  for (const [name, exception] of Object.entries(head.exceptions))
    if (!own(base.exceptions, name)) changes.push(`new exception ${name}`)
    else if (!sameException(base.exceptions[name], exception))
      changes.push(`changed exception ${name}`)
  if (!sameRules(base.rules, head.rules)) changes.push('changed naming rules')
  return changes
}

function sameException(a: Exception, b: Exception): boolean {
  return a.owner === b.owner && a.reason === b.reason && a.sunset === b.sunset
}

function sameRules(a: NamingRules, b: NamingRules): boolean {
  const domains = (rules: NamingRules) =>
    rules.domains ? [...rules.domains].sort().join() : null
  return a.requirePastTense === b.requirePastTense && domains(a) === domains(b)
}

function git(args: string[]): { status: number; stdout: string } {
  try {
    return {
      status: 0,
      stdout: execFileSync('git', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      }),
    }
  } catch (error) {
    return { status: (error as { status?: number }).status ?? 1, stdout: '' }
  }
}

function readBaselineAt(ref: string): Baseline | null {
  if (!ref) throw new Error('--base needs a git ref')
  if (git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status)
    throw new Error(`--base ${ref} is not a commit in this clone`)
  const listed = git(['ls-tree', '--name-only', ref, '--', BASELINE])
  if (listed.status) throw new Error(`Could not list ${BASELINE} at ${ref}`)
  if (!listed.stdout.trim()) return null
  const shown = git(['show', `${ref}:${BASELINE}`])
  if (shown.status) throw new Error(`Could not read ${BASELINE} at ${ref}`)
  return JSON.parse(shown.stdout) as Baseline
}

function labeled(changes: string[]): string[] {
  if (!changes.length) return []
  if (process.env.POSTHOG_EVENT_CHANGE_APPROVED === 'true') {
    process.stdout.write(
      `Approved by the ${LABEL} label:\n${changes.map((change) => `  ${change}`).join('\n')}\n`,
    )
    return []
  }
  return changes.map(
    (change) =>
      `${change}: dashboards depend on frozen names; add the ${LABEL} label once the insights are migrated`,
  )
}

async function main(argv: string[]): Promise<number> {
  const head = readBaseline()
  const problems: string[] = []

  const baseIndex = argv.indexOf('--base')
  if (baseIndex === -1) {
    problems.push(...checkRegistry(await loadRegistry(), head))
  } else {
    const ref = argv[baseIndex + 1] ?? ''
    const base = readBaselineAt(ref)
    if (base) problems.push(...labeled(compareBaselines(base, head)))
    else process.stdout.write(`No ${BASELINE} at ${ref}; nothing to compare\n`)
  }

  for (const warning of expiredExceptions(
    head,
    new Date().toISOString().slice(0, 10),
  ))
    process.stdout.write(`::warning::${warning}\n`)

  if (problems.length) {
    process.stderr.write(`${problems.join('\n')}\n`)
    return 1
  }
  process.stdout.write('Telemetry event names follow the taxonomy\n')
  return 0
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
)
  process.exitCode = await main(process.argv.slice(2))
