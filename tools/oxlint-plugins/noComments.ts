import type { AnyNode, Rule } from './astTypes'
import { publishedTypeScope } from './publishedTypes.ts'

type ReportedKind =
  | 'line'
  | 'block'
  | 'exportedJsdoc'
  | 'jsdoc'
  | 'instructionWithProse'

type CommentClass =
  | { readonly kind: ReportedKind }
  | { readonly kind: 'machineInstruction'; readonly instruction: string }
  | { readonly kind: 'publishedTypeJsdoc' }

interface ScriptComment {
  readonly type: string
  readonly value: string
  readonly range: readonly [number, number]
  readonly loc: {
    readonly start: { readonly line: number; readonly column: number }
    readonly end: { readonly line: number; readonly column: number }
  }
}

interface Instruction {
  readonly name: string
  readonly pattern: RegExp
  readonly blockOnly?: boolean
  readonly javaScriptOnly?: boolean
  readonly testOnly?: boolean
}

const DIRECTIVE_END = String.raw`(?![\w-])`

const RULE_LIST = String.raw`(?:\s+[\w@/.-]+(?:\s*,\s*[\w@/.-]+)*)?`

const CONFIG_ENTRY = String.raw`[\w$@/-]+(?::\s*(?:"[^"]*"|'[^']*'|\[(?:[^\]"']|"[^"]*"|'[^']*')*\]|[\w-]+))?`

export const MACHINE_INSTRUCTIONS: readonly Instruction[] = [
  {
    name: 'oxlint/eslint directive',
    pattern: new RegExp(
      String.raw`^(?:ox|es)lint-(?:disable(?:-next-line|-line)?|enable)${DIRECTIVE_END}${RULE_LIST}`,
    ),
  },
  {
    name: 'eslint config comment',
    pattern: new RegExp(
      String.raw`^(?:eslint|eslint-env|globals?|exported)\s+${CONFIG_ENTRY}(?:\s*,\s*${CONFIG_ENTRY})*`,
    ),
    blockOnly: true,
  },
  {
    name: '@ts-expect-error naming the compiler error a test asserts',
    pattern: /^@ts-expect-error(?![\w-])[^\n]*$/,
    testOnly: true,
  },
  {
    name: '@ts- directive',
    pattern: /^@ts-(?:expect-error|ignore|nocheck|check)(?![\w-])/,
  },
  {
    name: 'triple-slash directive',
    pattern: /^\/\s*<(?:reference|amd-module|amd-dependency)\b[^>]*\/>/,
  },
  {
    name: 'fallow-ignore',
    pattern: new RegExp(
      String.raw`^fallow-ignore(?:-next-line|-line|-file)?${DIRECTIVE_END}${RULE_LIST}`,
    ),
  },
  {
    name: '@vitest-environment',
    pattern: /^@(?:vitest|jest)-environment\s+[\w-]+/,
  },
  {
    name: '@vitest-environment-options',
    pattern: /^@vitest-environment-options\s+\{[^]*\}$/,
  },
  { name: 'no-fallthrough marker', pattern: /^falls?\s?through$/ },
  {
    name: 'coverage ignore',
    pattern:
      /^(?:c8|v8|istanbul)\s+ignore(?:\s+(?:next|start|stop|else|if|file))?(?:\s+\d+)?/,
  },
  {
    name: 'bundler annotation',
    pattern:
      /^(?:[#@]__PURE__|[#@]__NO_SIDE_EFFECTS__|@vite-ignore|webpack[A-Z]\w*:\s*(?:"[^"]*"|'[^']*'|\S+))/,
  },
  { name: 'formatter ignore', pattern: /^(?:prettier|oxfmt)-ignore(?![\w-])/ },
  { name: 'knip JSDoc tag', pattern: /^@knip\w+$/ },
  { name: 'deprecation tag', pattern: /^@deprecated\b[^]*$/ },
  {
    name: 'legal comment',
    pattern: /^(?:!|@license\b|@preserve\b)[^]*$/,
    blockOnly: true,
  },
  {
    name: 'JSDoc type annotation in a JavaScript file',
    pattern:
      /^(?:(?:@(?:param|typedef|template)\s+\{(?:[^{}\n]|\{(?:[^{}\n]|\{[^{}\n]*\})*\})*\}(?:\s+(?:\[[^\]\n]*\]|[\w.]+(?:\[\][\w.]*)*))?|@(?:type|satisfies|returns?)\s+\{(?:[^{}\n]|\{(?:[^{}\n]|\{[^{}\n]*\})*\})*\}|@template\s+\w+(?:\s*,\s*\w+)*|@callback\s+\w+)\s*)+/,
    javaScriptOnly: true,
  },
]

const JAVASCRIPT_FILE = /\.(?:js|mjs|cjs|jsx)$/
const DECLARATION_FILE = /\.d\.[cm]?ts$/
const TEST_FILE = /\.test\.tsx?$/

function isJsdoc(comment: ScriptComment): boolean {
  return (
    comment.type === 'Block' &&
    comment.value.startsWith('*') &&
    !comment.value.startsWith('**')
  )
}

function commentText(comment: ScriptComment): string {
  if (comment.type === 'Line') {
    return comment.value.startsWith('/')
      ? comment.value.trimEnd()
      : comment.value.trim()
  }
  return comment.value
    .replace(/^\*/, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\*?\s?/, ''))
    .join('\n')
    .trim()
}

function laterLines(text: string): string[] {
  return text
    .split('\n')
    .slice(1)
    .map((_, index, lines) => lines.slice(index).join('\n').trimStart())
}

function matchInstruction(
  comment: ScriptComment,
  filename: string,
): CommentClass | null {
  const text = commentText(comment)
  const instructions = MACHINE_INSTRUCTIONS.filter(
    ({ blockOnly, javaScriptOnly, testOnly }) =>
      !(blockOnly && comment.type !== 'Block') &&
      !(javaScriptOnly && !JAVASCRIPT_FILE.test(filename)) &&
      !(testOnly && !TEST_FILE.test(filename)),
  )
  for (const instruction of instructions) {
    const match = instruction.pattern.exec(text)
    if (!match) continue
    return match[0].length === text.length
      ? { kind: 'machineInstruction', instruction: instruction.name }
      : { kind: 'instructionWithProse' }
  }
  const later = laterLines(text)
  return instructions.some(({ pattern }) =>
    later.some((line) => pattern.test(line)),
  )
    ? { kind: 'instructionWithProse' }
    : null
}

interface SourceCodeLike {
  readonly text: string
  readonly ast: AnyNode
}

function isNode(value: unknown): value is AnyNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'range' in value &&
    Array.isArray(value.range)
  )
}

const NON_CHILD_KEYS = new Set(['parent', 'tokens', 'comments'])

function childNodes(node: AnyNode): AnyNode[] {
  return Object.entries(node).flatMap(([key, value]) =>
    NON_CHILD_KEYS.has(key) ? [] : [value].flat().filter(isNode),
  )
}

function deepestNodeAt(node: AnyNode, index: number): AnyNode {
  const child = childNodes(node).find(
    ({ range }) => range[0] <= index && index < range[1],
  )
  return child ? deepestNodeAt(child, index) : node
}

const UNION_OPERATORS = new Set(['|', '&'])

function nextCodeIndex(text: string, index: number): number {
  const match = /\S/.exec(text.slice(index))
  return match ? index + match.index : text.length
}

function documentedCodeIndex(
  text: string,
  index: number,
  commentsByStart: ReadonlyMap<number, ScriptComment>,
): number {
  const next = nextCodeIndex(text, index)
  const comment = commentsByStart.get(next)
  if (comment)
    return documentedCodeIndex(text, comment.range[1], commentsByStart)
  if (UNION_OPERATORS.has(text[next])) {
    return documentedCodeIndex(text, next + 1, commentsByStart)
  }
  return next
}

function sharesStartWithParent(node: AnyNode): boolean {
  const { parent } = node
  return (
    parent !== null &&
    parent.type !== 'Program' &&
    parent.range[0] === node.range[0]
  )
}

function outermostAtStart(node: AnyNode): AnyNode {
  return sharesStartWithParent(node) && node.parent
    ? outermostAtStart(node.parent)
    : node
}

function documentedNode(
  sourceCode: SourceCodeLike,
  comment: ScriptComment,
  commentsByStart: ReadonlyMap<number, ScriptComment>,
): AnyNode | null {
  const index = documentedCodeIndex(
    sourceCode.text,
    comment.range[1],
    commentsByStart,
  )
  const { range } = sourceCode.ast
  if (index < range[0] || index >= range[1]) return null
  const outermost = outermostAtStart(deepestNodeAt(sourceCode.ast, index))
  return outermost.range[0] === index ? outermost : null
}

const FUNCTION_TYPES = new Set([
  'ArrowFunctionExpression',
  'FunctionDeclaration',
  'FunctionExpression',
])

const EXPORT_TYPES = new Set([
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'TSExportAssignment',
])

const SCOPE_TYPES = new Set(['BlockStatement', 'StaticBlock'])

const CALL_TYPES = new Set(['CallExpression', 'NewExpression'])

function bindingNames(pattern: AnyNode): string[] {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name]
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        bindingNames(
          property.type === 'RestElement' ? property.argument : property.value,
        ),
      )
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) =>
        element ? bindingNames(element) : [],
      )
    case 'AssignmentPattern':
      return bindingNames(pattern.left)
    case 'RestElement':
      return bindingNames(pattern.argument)
    default:
      return []
  }
}

function declaredNames(statement: AnyNode): string[] {
  if (statement.type === 'VariableDeclaration') {
    return statement.declarations.flatMap((declarator) =>
      bindingNames(declarator.id),
    )
  }
  if (
    'id' in statement &&
    statement.id &&
    typeof statement.id === 'object' &&
    'name' in statement.id &&
    typeof statement.id.name === 'string'
  ) {
    return [statement.id.name]
  }
  return []
}

function isPrivateMember(node: AnyNode): boolean {
  return (
    ('accessibility' in node && node.accessibility === 'private') ||
    ('key' in node &&
      typeof node.key === 'object' &&
      'type' in node.key &&
      node.key.type === 'PrivateIdentifier')
  )
}

function isAmbientModule(node: AnyNode): boolean {
  return (
    node.type === 'TSModuleDeclaration' &&
    (node.declare || node.kind === 'global')
  )
}

interface ModuleExports {
  readonly names: ReadonlySet<string>
  readonly globalScript: boolean
}

function isExportBoundary(node: AnyNode): boolean {
  return EXPORT_TYPES.has(node.type) || isAmbientModule(node)
}

function isPrivateScope(node: AnyNode): boolean {
  return SCOPE_TYPES.has(node.type) || isPrivateMember(node)
}

function isFunctionBody(parent: AnyNode, node: AnyNode): boolean {
  return (
    FUNCTION_TYPES.has(parent.type) && 'body' in parent && parent.body === node
  )
}

function isExportedTopLevel(
  statement: AnyNode,
  exports: ModuleExports,
): boolean {
  return (
    exports.globalScript ||
    declaredNames(statement).some((name) => exports.names.has(name))
  )
}

function parentVerdict(
  node: AnyNode,
  exports: ModuleExports,
): boolean | undefined {
  const { parent } = node
  if (!parent || isFunctionBody(parent, node)) return false
  if (parent.type === 'Program') return isExportedTopLevel(node, exports)
  if (CALL_TYPES.has(parent.type)) return false
  return undefined
}

function exportVerdict(
  node: AnyNode,
  exports: ModuleExports,
): boolean | undefined {
  if (isExportBoundary(node)) return true
  if (isPrivateScope(node)) return false
  return parentVerdict(node, exports)
}

function isExported(node: AnyNode, exports: ModuleExports): boolean {
  const verdict = exportVerdict(node, exports)
  if (verdict !== undefined) return verdict
  return node.parent ? isExported(node.parent, exports) : false
}

type Statement = Extract<AnyNode, { type: 'Program' }>['body'][number]

const MODULE_STATEMENT_TYPES = new Set(['ImportDeclaration', ...EXPORT_TYPES])

function defaultExportValue(statement: Statement): AnyNode | undefined {
  if (statement.type === 'ExportDefaultDeclaration')
    return statement.declaration
  if (statement.type === 'TSExportAssignment') return statement.expression
  return undefined
}

function localSpecifierNames(statement: Statement): string[] {
  if (statement.type !== 'ExportNamedDeclaration' || statement.source) return []
  return statement.specifiers.flatMap((specifier) =>
    specifier.local.type === 'Identifier' ? [specifier.local.name] : [],
  )
}

function exportedNamesOf(statement: Statement): string[] {
  const value = defaultExportValue(statement)
  return value?.type === 'Identifier'
    ? [value.name]
    : localSpecifierNames(statement)
}

function moduleExports(program: AnyNode, filename: string): ModuleExports {
  if (program.type !== 'Program')
    return { names: new Set(), globalScript: false }
  const isModule = program.body.some((statement) =>
    MODULE_STATEMENT_TYPES.has(statement.type),
  )
  return {
    names: new Set(program.body.flatMap(exportedNamesOf)),
    globalScript: !isModule && DECLARATION_FILE.test(filename),
  }
}

function isInsideAmbientModule(node: AnyNode): boolean {
  return (
    isAmbientModule(node) ||
    (node.parent !== null && isInsideAmbientModule(node.parent))
  )
}

function isPublishedTypeDoc(node: AnyNode, filename: string): boolean {
  const scope = publishedTypeScope(filename)
  return (
    scope === 'exports' || (scope === 'ambient' && isInsideAmbientModule(node))
  )
}

function classifyComments(
  sourceCode: SourceCodeLike & {
    getAllComments(): readonly ScriptComment[]
  },
  filename: string,
): { comment: ScriptComment; class: CommentClass }[] {
  const comments = sourceCode
    .getAllComments()
    .filter((comment) => comment.type !== 'Shebang')
  const commentsByStart = new Map(
    comments.map((comment) => [comment.range[0], comment]),
  )
  const exports = moduleExports(sourceCode.ast, filename)
  return comments.map((comment) => {
    const instruction = matchInstruction(comment, filename)
    if (instruction?.kind === 'machineInstruction') {
      return { comment, class: instruction }
    }
    if (comment.type === 'Line') {
      return { comment, class: instruction ?? { kind: 'line' } }
    }
    if (!isJsdoc(comment)) {
      return { comment, class: instruction ?? { kind: 'block' } }
    }
    const node = documentedNode(sourceCode, comment, commentsByStart)
    const exported = node !== null && isExported(node, exports)
    if (exported && isPublishedTypeDoc(node, filename)) {
      return { comment, class: { kind: 'publishedTypeJsdoc' } }
    }
    return {
      comment,
      class: instruction ?? { kind: exported ? 'exportedJsdoc' : 'jsdoc' },
    }
  })
}

const MOVE_IT =
  'Say it with a name, a type, or a test, and put the reason in the commit message, the PR description, or an ADR. Only machine instructions such as oxlint-disable-next-line or @ts-expect-error may stay.'

export const noComments: Rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Allow only machine-instruction comments; see the no-comment policy in AGENTS.md',
    },
    schema: [],
    messages: {
      line: `Delete this line comment. ${MOVE_IT}`,
      block: `Delete this block comment. ${MOVE_IT}`,
      exportedJsdoc: `Delete this JSDoc, even on an exported API. ${MOVE_IT}`,
      jsdoc: `Delete this JSDoc on a non-exported symbol. ${MOVE_IT}`,
      instructionWithProse:
        'Keep the machine instruction and delete the prose after it. Put the reason in the commit message or PR description.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const entry of classifyComments(
          context.sourceCode,
          context.filename,
        )) {
          const { kind } = entry.class
          if (kind === 'machineInstruction' || kind === 'publishedTypeJsdoc')
            continue
          context.report({ loc: entry.comment.loc, messageId: kind })
        }
      },
    }
  },
}
