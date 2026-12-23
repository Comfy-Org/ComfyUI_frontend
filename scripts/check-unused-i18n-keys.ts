#!/usr/bin/env tsx
import { execSync } from 'child_process'
import * as fs from 'fs'

import { globSync } from 'glob'

import type { LocaleData } from './i18n-types'
import { isNestedLocaleData } from './i18n-types'

const GIT_SHOW_MAX_BUFFER = 10 * 1024 * 1024

const SOURCE_PATTERNS = [
  'src/**/*.{js,ts,vue}',
  'packages/mask-editor/src/ui/**/*.{ts,vue}',
  '!src/locales/**/*',
]
const DYNAMICALLY_REFERENCED_KEYS = [
  /^commands\./,
  /^settings\..*\.options\./,
  /^nodeDefs\./,
  /^templateWorkflows\./,
  /^dataTypes\./,
  /^contextMenu\./,
  /^color\./,
  /^onboardingCoachmarks\.[^.]+\.[^.]+\./,
  /^addCreditsDialog\./,
  /\.options\./,
]
const KEYS_GENERATED_BY_COLLECT_I18N_GENERAL = [
  /^menuLabels\./,
  /^settingsCategories\./,
  /^serverConfigItems\./,
  /^serverConfigCategories\./,
  /^nodeCategories\./,
]
const IGNORE_PATTERNS = [
  ...DYNAMICALLY_REFERENCED_KEYS,
  ...KEYS_GENERATED_BY_COLLECT_I18N_GENERAL,
]

function getStagedLocaleFiles(): string[] {
  try {
    const output = execSync('git diff --cached --name-only --diff-filter=AM', {
      encoding: 'utf-8',
    })
    return output
      .split('\n')
      .filter((file) => /^src\/locales\/[^./][^/]*\/[^/]+\.json$/.test(file))
  } catch {
    return []
  }
}

function extractKeys(obj: LocaleData, prefix = ''): string[] {
  const keys: string[] = []

  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key

    if (isNestedLocaleData(value)) {
      keys.push(...extractKeys(value, fullKey))
    } else {
      keys.push(fullKey)
    }
  }

  return keys
}

function getNewKeysFromStagedFiles(stagedFiles: string[]): Set<string> {
  const newKeys = new Set<string>()

  for (const file of stagedFiles) {
    try {
      const stagedContent = execSync(`git show :${file}`, {
        encoding: 'utf-8',
        maxBuffer: GIT_SHOW_MAX_BUFFER,
      })
      const stagedData: LocaleData = JSON.parse(stagedContent)
      const stagedKeys = new Set(extractKeys(stagedData))

      let headKeys = new Set<string>()
      try {
        const headContent = execSync(`git show HEAD:${file}`, {
          encoding: 'utf-8',
          maxBuffer: GIT_SHOW_MAX_BUFFER,
        })
        const headData: LocaleData = JSON.parse(headContent)
        headKeys = new Set(extractKeys(headData))
      } catch {}

      stagedKeys.forEach((key) => {
        if (!headKeys.has(key)) {
          newKeys.add(key)
        }
      })
    } catch (error) {
      console.error(`Error processing ${file}:`, error)
    }
  }

  return newKeys
}

function shouldIgnoreKey(key: string): boolean {
  return IGNORE_PATTERNS.some((pattern) => pattern.test(key))
}

function isKeyUsed(key: string, sourceFiles: string[]): boolean {
  const escapeRegex = (str: string) =>
    str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const escapedKey = escapeRegex(key)
  const lastPart = key.split('.').pop()
  const escapedLastPart = lastPart ? escapeRegex(lastPart) : ''

  const translateCallWithFullKey = new RegExp(
    `[t$]\\s*\\(\\s*['"\`]${escapedKey}['"\`]`,
    'g',
  )
  const translateCallWithAnyNamespaceAndLastPart = new RegExp(
    `[t$]\\s*\\(\\s*['"\`][^'"]+\\.${escapedLastPart}['"\`]`,
    'g',
  )
  const quotedFullKeyForDynamicLookup = new RegExp(
    `['"\`]${escapedKey}['"\`]`,
    'g',
  )
  const patterns = [
    translateCallWithFullKey,
    translateCallWithAnyNamespaceAndLastPart,
    quotedFullKeyForDynamicLookup,
  ]

  for (const file of sourceFiles) {
    const content = fs.readFileSync(file, 'utf-8')

    for (const pattern of patterns) {
      if (pattern.test(content)) {
        return true
      }
    }
  }

  return false
}

async function checkNewUnusedKeys() {
  const stagedLocaleFiles = getStagedLocaleFiles()

  if (stagedLocaleFiles.length === 0) {
    process.exit(0)
  }

  const newKeys = getNewKeysFromStagedFiles(stagedLocaleFiles)

  if (newKeys.size === 0) {
    process.exit(0)
  }

  const sourceFiles = globSync(SOURCE_PATTERNS)

  const unusedNewKeys: string[] = []

  newKeys.forEach((key) => {
    if (!shouldIgnoreKey(key) && !isKeyUsed(key, sourceFiles)) {
      unusedNewKeys.push(key)
    }
  })

  if (unusedNewKeys.length > 0) {
    console.warn('\n⚠️  Warning: Found unused NEW i18n keys:\n')

    for (const key of unusedNewKeys.sort()) {
      console.warn(`  - ${key}`)
    }

    console.warn(`\n✨ Total unused new keys: ${unusedNewKeys.length}`)
    console.warn(
      '\nThese keys were added but are not used anywhere in the codebase.',
    )
    console.warn('Consider using them or removing them in a future update.')

    process.exit(0)
  }
}

checkNewUnusedKeys().catch((err) => {
  console.error('Error checking unused keys:', err)
  process.exit(1)
})
