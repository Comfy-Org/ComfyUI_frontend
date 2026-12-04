import type { AnyNode, Rule } from './astTypes'

const SENTRY_MODULE = /^@sentry\//
const DATADOG_RUM_MODULE = '@datadog/browser-rum'

type SinkImport = 'captureException' | 'datadogRum' | 'sentryNamespace'

function sinkImportOf(source: string, imported: string): SinkImport | null {
  if (SENTRY_MODULE.test(source) && imported === 'captureException')
    return 'captureException'
  if (source === DATADOG_RUM_MODULE && imported === 'datadogRum')
    return 'datadogRum'
  return null
}

function propertyName(node: AnyNode): string | undefined {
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

export const noDirectErrorSinkCall: Rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Report failures through reportError() instead of calling captureException or datadogRum.addError'
    },
    schema: [],
    messages: {
      call: "Do not call {{name}} directly. Use reportError() from '@comfyorg/telemetry/reportError', which reaches both Sentry and Datadog. Tests may import the mocked sink to assert what reaches it; only the call is banned."
    }
  },
  create(context) {
    const sinks = new Map<string, SinkImport>()

    function sinkOf(node: AnyNode): SinkImport | undefined {
      return node.type === 'Identifier' ? sinks.get(node.name) : undefined
    }

    function calledSinkName(callee: AnyNode): string | undefined {
      if (sinkOf(callee) === 'captureException') return 'captureException'
      if (callee.type !== 'MemberExpression') return undefined
      const owner = sinkOf(callee.object)
      const property = propertyName(callee)
      if (owner === 'sentryNamespace' && property === 'captureException')
        return 'captureException'
      if (owner === 'datadogRum' && property === 'addError')
        return 'datadogRum.addError'
      return undefined
    }

    return {
      ImportDeclaration(node) {
        if (node.importKind === 'type') return
        const source = node.source.value
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportNamespaceSpecifier') {
            if (SENTRY_MODULE.test(source))
              sinks.set(specifier.local.name, 'sentryNamespace')
            continue
          }
          if (
            specifier.type !== 'ImportSpecifier' ||
            specifier.importKind === 'type' ||
            specifier.imported.type !== 'Identifier'
          )
            continue
          const sink = sinkImportOf(source, specifier.imported.name)
          if (sink) sinks.set(specifier.local.name, sink)
        }
      },
      CallExpression(node) {
        const name = calledSinkName(node.callee)
        if (name) context.report({ node, messageId: 'call', data: { name } })
      }
    }
  }
}
