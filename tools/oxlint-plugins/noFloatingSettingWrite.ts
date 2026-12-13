import type { AnyNode, Rule } from './astTypes'

const SETTING_STORE_NAME = /^settingStore$|SettingStore$/

function isSettingStore(node: AnyNode): boolean {
  if (node.type === 'Identifier') return SETTING_STORE_NAME.test(node.name)
  if (node.type === 'MemberExpression')
    return (
      !node.computed &&
      node.property.type === 'Identifier' &&
      SETTING_STORE_NAME.test(node.property.name)
    )
  if (node.type === 'CallExpression')
    return (
      node.callee.type === 'Identifier' &&
      node.callee.name === 'useSettingStore'
    )
  return false
}

function isSettingStoreSet(node: AnyNode | null | undefined): boolean {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'set' &&
    isSettingStore(node.callee.object)
  )
}

function isComputedSetter(node: AnyNode): boolean {
  const property = node.parent
  if (
    property?.type !== 'Property' ||
    property.value !== node ||
    property.key.type !== 'Identifier' ||
    property.key.name !== 'set'
  )
    return false
  const options = property.parent
  const call = options.parent
  return (
    options.type === 'ObjectExpression' &&
    call?.type === 'CallExpression' &&
    call.arguments[0] === options &&
    call.callee.type === 'Identifier' &&
    call.callee.name === 'computed'
  )
}

export const noFloatingSettingWrite: Rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow discarding the promise from settingStore.set; use setInBackground'
    },
    schema: [],
    messages: {
      floating:
        'A discarded settingStore.set() rejection leaks as an unhandled error. Await it, add .catch(), or call settingStore.setInBackground().'
    }
  },
  create(context) {
    return {
      UnaryExpression(node) {
        if (node.operator === 'void' && isSettingStoreSet(node.argument))
          context.report({ node, messageId: 'floating' })
      },
      ArrowFunctionExpression(node) {
        if (
          node.expression &&
          isSettingStoreSet(node.body) &&
          isComputedSetter(node)
        )
          context.report({ node: node.body, messageId: 'floating' })
      }
    }
  }
}
