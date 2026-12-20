export const COVERAGE_OUTPUT_DIR = './coverage/playwright'

export const coverageSourceFilter: Readonly<Record<string, boolean>> = {
  '**/node_modules/**': false,
  '**/browser_tests/**': false,
  '**/src/scripts/ui.ts': false,
  '**/src/scripts/ui/**': false,
  '**/*': true,
}
