import type { ExpressionFoldRule } from '@/platform/graphRepair/expressionFold'

/** Concatenate Text chains fold into one Format Text node. */
export const textFormatFold: ExpressionFoldRule = {
  target: {
    type: 'StringFormat',
    expressionWidget: 'f_string',
    inputGroup: 'values',
    variables: 'abcdefghijklmnopqrstuvwxyz'.split(''),
    variable: (name) => `{${name}}`,
    literal: (value) =>
      typeof value === 'string'
        ? value.replaceAll('{', '{{').replaceAll('}', '}}')
        : undefined,
  },
  templates: {
    StringConcatenate: '{string_a}{delimiter}{string_b}',
  },
}
