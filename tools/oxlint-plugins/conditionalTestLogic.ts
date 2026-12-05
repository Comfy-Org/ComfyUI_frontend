import type { AnyNode, NodeOf, Rule } from './astTypes'

type FunctionNode = NodeOf<
  'ArrowFunctionExpression' | 'FunctionDeclaration' | 'FunctionExpression'
>
type CallNode = NodeOf<'CallExpression'>

const TEST_NAME = /^(?:it|test|\w+Test)$/
const TEST_MODIFIERS = new Set([
  'concurrent',
  'each',
  'fails',
  'fixme',
  'for',
  'only',
  'runIf',
  'sequential',
  'skip',
  'skipIf',
  'slow'
])
const LOOP_METHODS = new Set(['forEach'])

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

function testApi(call: CallNode): 'test' | 'step' | undefined {
  const path = calleePath(call.callee)
  if (!path || !TEST_NAME.test(path[0])) return undefined
  const [, ...members] = path
  if (members[0] === 'step') return 'step'
  return members.every((member) => TEST_MODIFIERS.has(member))
    ? 'test'
    : undefined
}

function callbackRole(fn: FunctionNode): 'test' | 'step' | undefined {
  const call = fn.parent
  if (call.type !== 'CallExpression' || call.arguments[0] === fn) return
  if (!call.arguments.includes(fn)) return
  return testApi(call)
}

function isInTestBody(node: AnyNode): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === 'Program') return false
    if (!isFunction(current)) continue
    const role = callbackRole(current)
    if (role === 'test') return true
    if (role !== 'step') return false
  }
  return false
}

function isStatementBranch(node: NodeOf<'LogicalExpression'>): boolean {
  return node.parent.type === 'ExpressionStatement' && node.operator !== '??'
}

export const noConditionalTestLogic: Rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow conditionals and loops in a test body (docs/guidance/testing-principles.md)'
    },
    schema: [],
    messages: {
      conditional:
        '{{construct}} in a test body. A branch is two tests, a loop over inputs is a table (it.each), a loop over outputs is one assertion on the whole collection, narrowing is assert.exists.'
    }
  },
  create(context) {
    function check(node: AnyNode, construct: string) {
      if (isInTestBody(node)) {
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
      }
    }
  }
}
