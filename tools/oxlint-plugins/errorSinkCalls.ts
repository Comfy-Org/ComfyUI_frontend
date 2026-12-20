import type { AnyNode, Rule } from './astTypes'

const SENTRY_MODULE = /^@sentry\//
const DATADOG_RUM_MODULE = '@datadog/browser-rum'

type SinkImport =
  | 'captureException'
  | 'datadogRum'
  | 'sentryNamespace'
  | 'datadogNamespace'

function sinkImportOf(
  source: string,
  specifier: AnyNode,
): SinkImport | undefined {
  if (specifier.type === 'ImportNamespaceSpecifier') {
    if (SENTRY_MODULE.test(source)) return 'sentryNamespace'
    if (source === DATADOG_RUM_MODULE) return 'datadogNamespace'
    return undefined
  }
  if (
    specifier.type !== 'ImportSpecifier' ||
    specifier.importKind === 'type' ||
    specifier.imported.type !== 'Identifier'
  )
    return undefined
  const imported = specifier.imported.name
  if (SENTRY_MODULE.test(source) && imported === 'captureException')
    return 'captureException'
  if (source === DATADOG_RUM_MODULE && imported === 'datadogRum')
    return 'datadogRum'
  return undefined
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
        'Report failures through reportError() instead of calling captureException or datadogRum.addError',
    },
    schema: [],
    messages: {
      call: "Do not call {{name}} directly. Use reportError() from '@comfyorg/telemetry/reportError', which reaches both Sentry and Datadog. Tests may import the mocked sink to assert what reaches it; only the call is banned.",
    },
  },
  create(context) {
    function importedSink(node: AnyNode): SinkImport | undefined {
      if (node.type !== 'Identifier') return undefined
      for (
        let scope: ReturnType<typeof context.sourceCode.getScope> | null =
          context.sourceCode.getScope(node);
        scope;
        scope = scope.upper
      ) {
        const variable = scope.set.get(node.name)
        if (!variable) continue
        if (variable.defs.length === 0) return undefined
        const [def] = variable.defs
        if (
          def.type !== 'ImportBinding' ||
          def.parent?.type !== 'ImportDeclaration' ||
          def.parent.importKind === 'type'
        )
          return undefined
        return sinkImportOf(def.parent.source.value, def.node)
      }
      return undefined
    }

    function sinkOf(node: AnyNode): SinkImport | undefined {
      if (node.type !== 'MemberExpression') return importedSink(node)
      if (
        importedSink(node.object) === 'datadogNamespace' &&
        propertyName(node) === 'datadogRum'
      )
        return 'datadogRum'
      return undefined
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
      CallExpression(node) {
        const name = calledSinkName(node.callee)
        if (name) context.report({ node, messageId: 'call', data: { name } })
      },
    }
  },
}
