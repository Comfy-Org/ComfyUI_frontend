import type { AnyNode, NodeOf, Rule } from './astTypes'

type FunctionNode = NodeOf<
  'ArrowFunctionExpression' | 'FunctionDeclaration' | 'FunctionExpression'
>
type CallNode = NodeOf<'CallExpression'>
type IdentifierNode = NodeOf<'Identifier'>
type IsTestCallee = (id: IdentifierNode) => boolean

const TEST_NAME = /^(?:it|test|\w+Test)$/
const TEST_MODIFIERS = new Set([
  'concurrent',
  'each',
  'fail',
  'fails',
  'fixme',
  'for',
  'only',
  'runIf',
  'sequential',
  'skip',
  'skipIf',
  'slow',
])
const LOOP_METHODS = new Set(['forEach'])
const LOCAL_NON_TEST_DEFINITIONS = new Set([
  'CatchClause',
  'ClassName',
  'FunctionName',
  'Parameter',
])

function isFunction(node: AnyNode): node is FunctionNode {
  return (
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression'
  )
}

function calleePath(node: AnyNode): string[] | undefined {
  if (node.type === 'Identifier') return [node.name]
  if (node.type === 'CallExpression') return calleePath(node.callee)
  if (node.type === 'TaggedTemplateExpression') return calleePath(node.tag)
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.property.type === 'Identifier'
  ) {
    const object = calleePath(node.object)
    return object && [...object, node.property.name]
  }
  return undefined
}

function calleeRoot(node: AnyNode): IdentifierNode | undefined {
  if (node.type === 'Identifier') return node
  if (node.type === 'CallExpression') return calleeRoot(node.callee)
  if (node.type === 'TaggedTemplateExpression') return calleeRoot(node.tag)
  if (node.type === 'MemberExpression') return calleeRoot(node.object)
  return undefined
}

function testApi(
  call: CallNode,
  isTestCallee: IsTestCallee,
): 'test' | 'step' | undefined {
  const path = calleePath(call.callee)
  const root = calleeRoot(call.callee)
  if (!path || !root || !isTestCallee(root)) return undefined
  const [, ...members] = path
  if (members[0] === 'step') return 'step'
  return members.every((member) => TEST_MODIFIERS.has(member))
    ? 'test'
    : undefined
}

function callbackRole(
  fn: FunctionNode,
  isTestCallee: IsTestCallee,
): 'test' | 'step' | undefined {
  const call = fn.parent
  if (call.type !== 'CallExpression' || call.arguments[0] === fn) return
  if (!call.arguments.includes(fn)) return
  return testApi(call, isTestCallee)
}

function isInTestBody(node: AnyNode, isTestCallee: IsTestCallee): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === 'Program') return false
    if (!isFunction(current)) continue
    const role = callbackRole(current, isTestCallee)
    if (role === 'test') return true
    if (role !== 'step') return false
  }
  return false
}

function isDiscardedWrapper(node: AnyNode): boolean {
  return (
    node.type === 'AwaitExpression' ||
    node.type === 'ParenthesizedExpression' ||
    (node.type === 'UnaryExpression' && node.operator === 'void')
  )
}

function isDiscardedResult(node: AnyNode | null): boolean {
  if (!node) return false
  if (node.type === 'ExpressionStatement') return true
  return isDiscardedWrapper(node) && isDiscardedResult(node.parent)
}

function isStatementBranch(node: NodeOf<'LogicalExpression'>): boolean {
  return node.operator !== '??' && isDiscardedResult(node.parent)
}

export const noConditionalTestLogic: Rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow conditionals and loops in a test body (docs/guidance/testing-principles.md)',
    },
    schema: [],
    messages: {
      conditional:
        '{{construct}} in a test body. A branch is two tests, a loop over inputs is a table (it.each), a loop over outputs is one assertion on the whole collection, narrowing is assert.exists.',
    },
  },
  create(context) {
    function resolve(id: IdentifierNode) {
      for (
        let scope: ReturnType<typeof context.sourceCode.getScope> | null =
          context.sourceCode.getScope(id);
        scope;
        scope = scope.upper
      ) {
        const variable = scope.set.get(id.name)
        if (variable) return variable
      }
      return undefined
    }
    function isTestCallee(
      id: IdentifierNode,
      seen = new Set<unknown>(),
    ): boolean {
      const variable = resolve(id)
      const definition = variable?.defs.at(0)
      if (definition && LOCAL_NON_TEST_DEFINITIONS.has(definition.type))
        return false
      if (TEST_NAME.test(id.name)) return true
      if (!variable || seen.has(variable)) return false
      seen.add(variable)
      const declarator = definition?.node
      if (
        declarator?.type !== 'VariableDeclarator' ||
        declarator.id.type !== 'Identifier'
      )
        return false
      const { init } = declarator
      if (init?.type !== 'CallExpression') return false
      const base = calleeRoot(init.callee)
      return (
        calleePath(init.callee)?.at(-1) === 'extend' &&
        base !== undefined &&
        isTestCallee(base, seen)
      )
    }
    function check(node: AnyNode, construct: string) {
      if (isInTestBody(node, isTestCallee)) {
        context.report({ node, messageId: 'conditional', data: { construct } })
      }
    }
    return {
      IfStatement: (node) => check(node, 'if'),
      ConditionalExpression: (node) => check(node, 'ternary'),
      SwitchStatement: (node) => check(node, 'switch'),
      ForStatement: (node) => check(node, 'for'),
      ForInStatement: (node) => check(node, 'for-in'),
      ForOfStatement: (node) =>
        check(node, node.await ? 'for-await-of' : 'for-of'),
      WhileStatement: (node) => check(node, 'while'),
      DoWhileStatement: (node) => check(node, 'do-while'),
      LogicalExpression(node) {
        if (isStatementBranch(node)) check(node, `${node.operator} statement`)
      },
      CallExpression(node) {
        const { callee } = node
        if (
          callee.type === 'MemberExpression' &&
          !callee.computed &&
          callee.property.type === 'Identifier' &&
          LOOP_METHODS.has(callee.property.name)
        ) {
          check(node, callee.property.name)
        }
      },
    }
  },
}
