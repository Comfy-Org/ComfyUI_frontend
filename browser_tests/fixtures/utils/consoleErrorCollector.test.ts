import {
  collectedErrors,
  perExtensionLoadReports,
} from '@e2e/fixtures/utils/consoleErrorCollector'
import type { ConsoleMessage } from '@playwright/test'
import { describe, expect, it } from 'vitest'

function consoleMessage(
  type: ConsoleMessage['type'],
  text: string,
  url = '',
): Pick<ConsoleMessage, 'text' | 'type' | 'location'> {
  return {
    text: () => text,
    type: () => type,
    location: () => ({
      url,
      line: 0,
      column: 0,
      lineNumber: 0,
      columnNumber: 0,
    }),
  }
}

describe('perExtensionLoadReports', () => {
  it('splits the extension load report into one error per extension with its cause', () => {
    expect(
      perExtensionLoadReports(
        "[Reported error]: error_loading_extension AggregateError: Error loading extensions\n    at reportExtensionLoadFailures (http://localhost:8188/assets/main-abc.js:1:1)\nFailed extensions: /extensions/WhatDreamsCost-ComfyUI/ltx_director_guide.js, /extensions/My Pack, v2/widget.js\nFailed extension: /extensions/WhatDreamsCost-ComfyUI/ltx_director_guide.js: Unexpected token '}'\nFailed extension: /extensions/My Pack, v2/widget.js: Unexpected end of input",
      ),
    ).toEqual([
      "[Reported error]: error_loading_extension /extensions/WhatDreamsCost-ComfyUI/ltx_director_guide.js: Unexpected token '}'",
      '[Reported error]: error_loading_extension /extensions/My Pack, v2/widget.js: Unexpected end of input',
    ])
  })

  it('keeps a report without per-extension lines whole', () => {
    const report =
      '[Reported error]: error_loading_extension AggregateError: Error loading extensions'

    expect(perExtensionLoadReports(report)).toEqual([report])
  })
})

describe('collectedErrors', () => {
  it('normalizes raw extension load failure warnings by line', () => {
    const text = [
      "Failed extension: /extensions/Pack/widget.js: SyntaxError: Unexpected token '}'",
      '    at load (http://localhost:8188/extensions/Pack/widget.js:1:1)',
    ].join('\n')

    expect(collectedErrors(consoleMessage('warning', text))).toEqual([
      "[Reported error]: error_loading_extension /extensions/Pack/widget.js: SyntaxError: Unexpected token '}'",
    ])
  })

  it('ignores the omitted extension failures warning', () => {
    expect(
      collectedErrors(
        consoleMessage(
          'warning',
          'Additional custom node extension failures are omitted after the first 10.',
        ),
      ),
    ).toEqual([])
  })

  it('keeps aggregate extension load reports compatible', () => {
    expect(
      collectedErrors(
        consoleMessage(
          'warning',
          '[Reported error]: error_loading_extension AggregateError: Error loading extensions\nFailed extension: /extensions/Pack/widget.js: TypeError: boom',
        ),
      ),
    ).toEqual([
      '[Reported error]: error_loading_extension /extensions/Pack/widget.js: TypeError: boom',
    ])
  })

  it('keeps a raw failure prefix on errors as an ordinary error', () => {
    const text =
      'Failed extension: /extensions/Pack/widget.js: SyntaxError: boom'

    expect(
      collectedErrors(
        consoleMessage('error', text, 'http://localhost:8188/widget.js'),
      ),
    ).toEqual([`${text} [http://localhost:8188/widget.js]`])
  })
})
