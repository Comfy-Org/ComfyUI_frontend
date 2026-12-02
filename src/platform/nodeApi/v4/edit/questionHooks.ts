import { editWhileAsked } from '@/platform/nodeApi/shared/invalidArgument'

let asked: string | undefined

/** Runs a hook the host asks a question; an edit it makes throws a `TypeError`, so the hook only answers. */
export function asking<T>(hook: string, ask: () => T): T {
  const outer = asked
  asked = hook
  try {
    return ask()
  } finally {
    asked = outer
  }
}

/** Throws a `TypeError` for an edit made while a question hook runs. */
export function refuseEditWhileAsked(): void {
  if (asked !== undefined) throw editWhileAsked(asked)
}
