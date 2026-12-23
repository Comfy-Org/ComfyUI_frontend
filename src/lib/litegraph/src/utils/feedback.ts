import { litegraph } from '@/lib/litegraph/src/litegraphInstance'

const UNIQUE_MESSAGE_LIMIT = 10_000
const sentWarnings: Set<string> = new Set()

export function warnDeprecated(message: string, source?: object): void {
  if (!litegraph().alwaysRepeatWarnings) {
    if (sentWarnings.has(message)) return

    if (sentWarnings.size > UNIQUE_MESSAGE_LIMIT) return

    sentWarnings.add(message)
  }

  for (const callback of litegraph().onDeprecationWarning) {
    callback(message, source)
  }
}

export function defineDeprecatedProperty<T>(
  target: T,
  deprecatedKey: string,
  currentKey: keyof T & string,
  message: string,
): void {
  Object.defineProperty(target, deprecatedKey, {
    get() {
      warnDeprecated(message)
      return this[currentKey]
    },
    set(value: unknown) {
      warnDeprecated(message)
      this[currentKey] = value
    },
    configurable: true,
    enumerable: false,
  })
}
