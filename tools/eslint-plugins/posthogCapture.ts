import type { Rule } from 'eslint'

type Shape = { readonly [key: string]: unknown }

const POSTHOG = /posthog/i
const ADR = 'docs/adr/TELEMETRY-EVENTS-0079-posthog-event-naming.md'
const WRAPPERS = new Set([
  'ChainExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
])

function isShape(value: unknown): value is Shape {
  return typeof value === 'object' && value !== null
}

function keyName(node: unknown, computed: unknown): string | undefined {
  if (!isShape(node)) return undefined
  if (
    !computed &&
    (node.type === 'Identifier' || node.type === 'PrivateIdentifier') &&
    typeof node.name === 'string'
  )
    return node.name
  if (node.type === 'Literal' && typeof node.value === 'string')
    return node.value
  return undefined
}

function memberName(node: unknown): string | undefined {
  return isShape(node) ? keyName(node.property, node.computed) : undefined
}

function namesPostHog(node: unknown): boolean {
  if (!isShape(node) || typeof node.type !== 'string') return false
  if (WRAPPERS.has(node.type)) return namesPostHog(node.expression)
  switch (node.type) {
    case 'Identifier':
      return typeof node.name === 'string' && POSTHOG.test(node.name)
    case 'MemberExpression':
      return POSTHOG.test(memberName(node) ?? '') || namesPostHog(node.object)
    case 'CallExpression':
      return namesPostHog(node.callee)
    default:
      return false
  }
}

function destructuresCapture(pattern: unknown): boolean {
  return (
    isShape(pattern) &&
    pattern.type === 'ObjectPattern' &&
    Array.isArray(pattern.properties) &&
    pattern.properties.some(
      (property: unknown) =>
        isShape(property) &&
        property.type === 'Property' &&
        keyName(property.key, property.computed) === 'capture',
    )
  )
}

const noRawCapture: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Send PostHog events through the telemetry providers so every name is registered and checked',
    },
    messages: {
      raw: `Track this through useTelemetry() and add the name to TelemetryEvents. A raw PostHog capture skips the event-name check in ${ADR}.`,
    },
    schema: [],
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (memberName(node) === 'capture' && namesPostHog(node.object))
          context.report({ node, messageId: 'raw' })
      },
      AssignmentExpression(node) {
        if (namesPostHog(node.right) && destructuresCapture(node.left))
          context.report({ node, messageId: 'raw' })
      },
      VariableDeclarator(node) {
        if (namesPostHog(node.init) && destructuresCapture(node.id))
          context.report({ node, messageId: 'raw' })
      },
    }
  },
}

export default {
  meta: { name: 'posthog-capture' },
  rules: { 'no-raw-capture': noRawCapture },
}
