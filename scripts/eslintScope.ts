import path from 'node:path'

export const templateFiles = ['**/*.vue']

export const tailwindScriptFiles = ['{src,apps,packages}/**/*.{ts,tsx}']
export const tailwindScriptIgnores = ['**/*.test.{ts,tsx}', '**/*.d.ts']

const matchesAny = (fileName: string, patterns: string[]) =>
  patterns.some((pattern) => path.matchesGlob(fileName, pattern))

export function isEslintFile(fileName: string): boolean {
  return (
    matchesAny(fileName, templateFiles) ||
    (matchesAny(fileName, tailwindScriptFiles) &&
      !matchesAny(fileName, tailwindScriptIgnores))
  )
}
