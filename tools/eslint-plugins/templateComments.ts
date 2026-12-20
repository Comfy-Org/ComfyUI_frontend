import type { Rule } from 'eslint'

interface TemplateComment {
  readonly type: string
  readonly value: string
  readonly range: [number, number]
}

interface DocumentFragment {
  readonly comments: readonly TemplateComment[]
}

const TEMPLATE_INSTRUCTIONS: readonly (readonly [string, RegExp])[] = [
  [
    'eslint directive',
    /^eslint-(?:disable(?:-next-line|-line)?|enable)(?:\s+[\w@/.-]+(?:\s*,\s*[\w@/.-]+)*)?$/,
  ],
  [
    'vue language tools directive',
    /^@vue-(?:ignore|expect-error|skip)$|^@vue-generic\s+\{[^]*\}$/,
  ],
  [
    'fallow-ignore',
    /^fallow-ignore(?:-next-line|-line|-file)?(?:\s+[\w@/.-]+(?:\s*,\s*[\w@/.-]+)*)?$/,
  ],
  ['formatter ignore', /^(?:prettier|oxfmt)-ignore(?:-attribute)?$/],
]

const EXPRESSION_INSTRUCTIONS = TEMPLATE_INSTRUCTIONS.filter(
  ([name]) => name === 'fallow-ignore',
)

function templateInstruction(comment: TemplateComment): string | null {
  const instructions =
    comment.type === 'HTMLComment'
      ? TEMPLATE_INSTRUCTIONS
      : EXPRESSION_INSTRUCTIONS
  const text = comment.value.trim()
  const match = instructions.find(([, pattern]) => pattern.test(text))
  return match ? match[0] : null
}

function documentFragment(
  services: Rule.RuleContext['sourceCode']['parserServices'],
): DocumentFragment | null {
  if (
    !services ||
    typeof services !== 'object' ||
    !('getDocumentFragment' in services) ||
    typeof services.getDocumentFragment !== 'function'
  ) {
    return null
  }
  const fragment: unknown = services.getDocumentFragment()
  return fragment && typeof fragment === 'object' && 'comments' in fragment
    ? (fragment as DocumentFragment)
    : null
}

const noTemplateComments: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Allow only machine-instruction comments in Vue SFC markup; see the no-comment policy in AGENTS.md',
    },
    schema: [],
    messages: {
      template:
        'Delete this template comment. Say it with a component or a name, and put the reason in the commit message, the PR description, or an ADR.',
    },
  },
  create(context) {
    return {
      Program() {
        const fragment = documentFragment(context.sourceCode.parserServices)
        if (!fragment) return
        for (const comment of fragment.comments) {
          if (templateInstruction(comment)) continue
          context.report({
            loc: {
              start: context.sourceCode.getLocFromIndex(comment.range[0]),
              end: context.sourceCode.getLocFromIndex(comment.range[1]),
            },
            messageId: 'template',
          })
        }
      },
    }
  },
}

export default {
  rules: { 'no-template-comments': noTemplateComments },
}
