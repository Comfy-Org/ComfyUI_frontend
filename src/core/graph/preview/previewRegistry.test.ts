import { describe, expect, it } from 'vitest'

import { previewFunctionFor } from '@/core/graph/preview/previewRegistry'
import type {
  PreviewContext,
  PreviewValue,
} from '@/core/graph/preview/previewRegistry'

const image: PreviewValue = { kind: 'image', urls: ['/view?filename=a.png'] }

function previewOf(
  nodeType: string,
  outputName: string,
  values: Record<string, unknown>,
  inputs: Record<string, PreviewValue> = {},
) {
  const context: PreviewContext = {
    input: (name) => inputs[name],
    widget: (name, unlinkedDefault) =>
      Object.hasOwn(values, name) ? values[name] : unlinkedDefault,
    widgetPreview: () => undefined,
    linkedInputs: (group) =>
      Object.keys(values).filter((name) => name.startsWith(`${group}.`)),
  }
  return previewFunctionFor(nodeType, outputName)?.(context)
}

describe('text previews', () => {
  it.for([
    ['RegexMatch', 'matches', { case_insensitive: undefined }],
    ['RegexReplace', 'STRING', { replace: 'dog', count: undefined }],
  ] as const)('waits for linked options in %s', ([node, output, options]) => {
    expect(
      previewOf(node, output, {
        string: 'CAT cat',
        regex_pattern: 'cat',
        ...options,
      }),
    ).toBeUndefined()
  })

  it.for([
    [
      'StringFormat',
      { f_string: '{a}{a}{a}{a}', 'values.a': 'a'.repeat(20_000) },
    ],
    [
      'StringReplace',
      { string: 'a'.repeat(100), find: '', replace: 'b'.repeat(1000) },
    ],
    [
      'RegexReplace',
      {
        string: 'a'.repeat(100),
        regex_pattern: 'a',
        replace: 'b'.repeat(1000),
      },
    ],
  ] as const)('defers oversized output from %s', ([node, values]) => {
    expect(previewOf(node, 'STRING', values)).toEqual({
      kind: 'requiresRun',
      reason: 'textLimit',
    })
  })

  it.for([
    {
      node: 'StringFormat',
      output: 'STRING',
      values: { f_string: '{{{a}}} {a}', 'values.a': 'cat' },
      expected: '{cat} cat',
    },
    {
      node: 'StringFormat',
      output: 'STRING',
      values: { f_string: 'Enabled: {a}', 'values.a': false },
      expected: 'Enabled: False',
    },
    {
      node: 'RegexMatch',
      output: 'matches',
      values: { string: 'CaT', regex_pattern: 'cat', case_insensitive: true },
      expected: true,
    },
    {
      node: 'RegexExtract',
      output: 'STRING',
      values: { string: 'Cat CAT', regex_pattern: 'cat', mode: 'All Matches' },
      expected: 'Cat\nCAT',
    },
    {
      node: 'RegexReplace',
      output: 'STRING',
      values: {
        string: 'Cat CAT',
        regex_pattern: 'cat',
        replace: '$&',
        count: 1,
      },
      expected: '$& CAT',
    },
    {
      node: 'JsonExtractString',
      output: 'STRING',
      values: {
        json_string:
          'Result:\n```json\n{"a": true, "b": {"s":"}"}}\n``` followed by }',
        key: 'a',
      },
      expected: 'True',
    },
    {
      node: 'StringConcatenate',
      output: 'STRING',
      values: { string_a: 'cat', string_b: 'dog', delimiter: ', ' },
      expected: 'cat, dog',
    },
    {
      node: 'StringSubstring',
      output: 'STRING',
      values: { string: 'héllo wörld', start: 1, end: -2 },
      expected: 'éllo wör',
    },
    {
      node: 'StringSubstring',
      output: 'STRING',
      values: { string: 'hello', start: 4, end: 1 },
      expected: '',
    },
    {
      node: 'StringLength',
      output: 'length',
      values: { string: 'a😀b' },
      expected: 3,
    },
    {
      node: 'CaseConverter',
      output: 'STRING',
      values: { string: 'hELLO wORLD', mode: 'Capitalize' },
      expected: 'Hello world',
    },
    {
      node: 'CaseConverter',
      output: 'STRING',
      values: { string: "they're 1st", mode: 'Title Case' },
      expected: "They'Re 1St",
    },
    {
      node: 'CaseConverter',
      output: 'STRING',
      values: { string: 'abc', mode: 'UPPERCASE' },
      expected: 'ABC',
    },
    {
      node: 'StringTrim',
      output: 'STRING',
      values: { string: '  pad  ', mode: 'Left' },
      expected: 'pad  ',
    },
    {
      node: 'StringTrim',
      output: 'STRING',
      values: { string: '\u0085pad\u001f', mode: 'Both' },
      expected: 'pad',
    },
    {
      node: 'StringTrim',
      output: 'STRING',
      values: { string: ' \uFEFFpad\u0085', mode: 'Right' },
      expected: ' \uFEFFpad',
    },
    {
      node: 'StringReplace',
      output: 'STRING',
      values: { string: 'a.b.c', find: '.', replace: '$&-' },
      expected: 'a$&-b$&-c',
    },
    {
      node: 'StringReplace',
      output: 'STRING',
      values: { string: '😀', find: '', replace: '-' },
      expected: '-😀-',
    },
    {
      node: 'StringContains',
      output: 'contains',
      values: { string: 'Hello', substring: 'hELL', case_sensitive: false },
      expected: true,
    },
    {
      node: 'StringContains',
      output: 'contains',
      values: { string: 'Hello', substring: 'hELL', case_sensitive: true },
      expected: false,
    },
    {
      node: 'StringCompare',
      output: 'BOOLEAN',
      values: {
        string_a: 'Prefix rest',
        string_b: 'prefix',
        mode: 'Starts With',
        case_sensitive: false,
      },
      expected: true,
    },
    {
      node: 'StringCompare',
      output: 'BOOLEAN',
      values: {
        string_a: 'abc',
        string_b: 'ab',
        mode: 'Ends With',
        case_sensitive: true,
      },
      expected: false,
    },
  ])(
    '$node with $values gives $expected',
    ({ node, output, values, expected }) => {
      expect(previewOf(node, output, values)).toEqual({
        kind: 'value',
        value: expected,
      })
    },
  )

  it('previews nothing while an input has no value yet', () => {
    expect(
      previewOf('StringConcatenate', 'STRING', {
        string_a: 'cat',
        delimiter: '',
      }),
    ).toBeUndefined()
  })

  it.for(['Capitalize', 'Title Case'])(
    'defers non-ASCII %s to execution',
    (mode) => {
      expect(
        previewOf('CaseConverter', 'STRING', { string: '𐐨TEST', mode }),
      ).toEqual({ kind: 'requiresRun', reason: 'unicodeCaseConversion' })
    },
  )

  it.for([
    {
      node: 'StringFormat',
      output: 'STRING',
      values: { f_string: '{a:>5}', 'values.a': 'cat' },
      reason: 'formatSyntax',
    },
    {
      node: 'StringFormat',
      output: 'STRING',
      values: { f_string: '{a}', 'values.a': 5 },
      reason: 'formatValue',
    },
    {
      node: 'RegexMatch',
      output: 'matches',
      values: { string: 'cat', regex_pattern: '\\w+' },
      reason: 'regexPattern',
    },
    {
      node: 'JsonExtractString',
      output: 'STRING',
      values: { json_string: '{"a": 1.0}', key: 'a' },
      reason: 'jsonValue',
    },
  ])('$node requires a run for $reason', ({ node, output, values, reason }) => {
    expect(previewOf(node, output, values)).toEqual({
      kind: 'requiresRun',
      reason,
    })
  })
})

describe('logic previews', () => {
  it.for([
    { node: 'ComfyNotNode', values: { value: '' }, expected: true },
    { node: 'ComfyNotNode', values: { value: 0.5 }, expected: false },
    {
      node: 'ComfyAndNode',
      values: { 'values.value0': true, 'values.value1': 'x' },
      expected: true,
    },
    {
      node: 'ComfyAndNode',
      values: { 'values.value0': true, 'values.value1': 0 },
      expected: false,
    },
    {
      node: 'ComfyOrNode',
      values: { 'values.value0': false, 'values.value1': 3 },
      expected: true,
    },
    {
      node: 'ComfyOrNode',
      values: { 'values.value0': false, 'values.value1': '' },
      expected: false,
    },
    {
      node: 'ComfyAndNode',
      values: { 'values.value0': false, 'values.value1': undefined },
      expected: false,
    },
    {
      node: 'ComfyOrNode',
      values: { 'values.value0': true, 'values.value1': undefined },
      expected: true,
    },
  ])('$node with $values gives $expected', ({ node, values, expected }) => {
    expect(previewOf(node, 'BOOLEAN', values)).toEqual({
      kind: 'value',
      value: expected,
    })
  })

  it('previews nothing when a linked value has no Python truth the client knows', () => {
    expect(
      previewOf('ComfyAndNode', 'BOOLEAN', {
        'values.value0': true,
        'values.value1': { x: 1 },
      }),
    ).toBeUndefined()
  })

  it.for([
    { switchValue: true, expected: image },
    { switchValue: false, expected: { kind: 'value', value: 7 } },
  ])(
    'Switch set to $switchValue passes the selected input through',
    ({ switchValue, expected }) => {
      expect(
        previewOf(
          'ComfySwitchNode',
          'output',
          { switch: switchValue },
          { on_true: image, on_false: { kind: 'value', value: 7 } },
        ),
      ).toEqual(expected)
    },
  )
})
