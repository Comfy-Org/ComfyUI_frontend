import type { Rule } from './astTypes'

const DIRECTIVE = /^[/*\s]*@ts-expect-error(?![\w-])(?<description>.*)$/s
const TEST_FILE = /\.test\.tsx?$/
const MINIMUM_DESCRIPTION_LENGTH = 3

function lastLine(text: string): string {
  return text.slice(text.lastIndexOf('\n') + 1)
}

function describedLength(description: string): number {
  return description.replace(/^[\s:-]+/, '').trim().length
}

export const tsExpectErrorAssertsCompilerError: Rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Allow @ts-expect-error only in tests, where it asserts a compiler error'
    },
    schema: [],
    messages: {
      outsideTest:
        'Do not suppress a compiler error. @ts-expect-error is allowed only in a *.test.ts(x) file that asserts the compiler rejects a line. Fix the type instead: narrow it, parse unknown input at the boundary, or correct the source type (docs/guidance/typescript.md).',
      undescribed:
        'Name the compiler error this @ts-expect-error asserts. Test files may use the directive on purpose, to prove the compiler rejects a line, but lint cannot tell that from a suppression; to pass invalid runtime input, type it as unknown instead.'
    }
  },
  create(context) {
    const inTest = TEST_FILE.test(context.filename)
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === 'Shebang') continue
          const match = DIRECTIVE.exec(lastLine(comment.value))
          if (!match?.groups) continue
          if (!inTest) {
            context.report({ node: comment, messageId: 'outsideTest' })
          } else if (
            describedLength(match.groups.description) <
            MINIMUM_DESCRIPTION_LENGTH
          ) {
            context.report({ node: comment, messageId: 'undescribed' })
          }
        }
      }
    }
  }
}
