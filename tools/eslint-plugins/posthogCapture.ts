import type { Rule } from 'eslint'

type Node = Extract<Rule.Node, { type: 'CallExpression' }>['callee']

const POSTHOG = /posthog/i
const ADR = 'docs/adr/TELEMETRY-EVENTS-0079-posthog-event-naming.md'

function propertyName(node: Node): string | undefined {
  if (node.type !== 'MemberExpression') return undefined
  if (!node.computed && node.property.type === 'Identifier')
    return node.property.name
  if (
    node.property.type === 'Literal' &&
    typeof node.property.value === 'string'
  )
    return node.property.value
  return undefined
}

function namesPostHog(node: Node): boolean {
  if (node.type === 'ChainExpression') return namesPostHog(node.expression)
  if (node.type === 'Identifier') return POSTHOG.test(node.name)
  if (node.type === 'MemberExpression')
    return POSTHOG.test(propertyName(node) ?? '') || namesPostHog(node.object)
  return false
}

const noRawCapture: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Send PostHog events through the telemetry providers so every name is registered and checked'
    },
    messages: {
      raw: `Track this through useTelemetry() and add the name to TelemetryEvents. A raw PostHog capture skips the event-name check in ${ADR}.`
    },
    schema: []
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee =
          node.callee.type === 'ChainExpression'
            ? node.callee.expression
            : node.callee
        if (
          callee.type === 'MemberExpression' &&
          propertyName(callee) === 'capture' &&
          namesPostHog(callee.object)
        )
          context.report({ node, messageId: 'raw' })
      },
      VariableDeclarator(node) {
        if (
          node.id.type === 'ObjectPattern' &&
          node.init &&
          namesPostHog(node.init) &&
          node.id.properties.some(
            (property) =>
              property.type === 'Property' &&
              property.key.type === 'Identifier' &&
              property.key.name === 'capture'
          )
        )
          context.report({ node, messageId: 'raw' })
      }
    }
  }
}

export default {
  meta: { name: 'posthog-capture' },
  rules: { 'no-raw-capture': noRawCapture }
}
