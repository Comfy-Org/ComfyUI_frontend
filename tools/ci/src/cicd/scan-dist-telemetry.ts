import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

export interface DistCheck {
  id: string
  label: string
  kind: 'font-files' | 'text-patterns'
  patterns: readonly RegExp[]
  failureTitle: string
  guidance: readonly string[]
}

const FONT_EXTENSIONS = new Set(['.woff', '.woff2', '.ttf', '.otf'])
const SCANNED_ASSET_EXTENSIONS = new Set(['.html', '.js'])

const TELEMETRY_GUIDANCE = [
  '1. Use the TelemetryProvider pattern (see src/platform/telemetry/)',
  '2. Call telemetry via useTelemetry() hook',
  '3. Use conditional dynamic imports behind isCloud checks'
] as const

export const DIST_CHECKS: readonly DistCheck[] = [
  {
    id: 'fonts',
    label: 'proprietary fonts',
    kind: 'font-files',
    patterns: [/(?:abcrom|ppformula)/i],
    failureTitle: 'Found proprietary font files in dist!',
    guidance: [
      'ABCROM and PP Formula fonts are proprietary and should not ship to OSS builds.',
      '1. Use conditional font loading based on isCloud',
      '2. Ensure fonts are dynamically imported, not bundled',
      '3. Check vite config for font handling'
    ]
  },
  {
    id: 'gtm',
    label: 'Google Tag Manager',
    kind: 'text-patterns',
    patterns: [
      /Google Tag Manager/,
      /\bgtm\.js\b/i,
      /googletagmanager\.com\/gtm\.js\?id=/i,
      /googletagmanager\.com\/ns\.html\?id=/i
    ],
    failureTitle: 'Google Tag Manager references found in dist assets!',
    guidance: ['GTM must be properly tree-shaken from OSS builds.']
  },
  {
    id: 'mixpanel',
    label: 'Mixpanel',
    kind: 'text-patterns',
    patterns: [
      /mixpanel\.init/i,
      /mixpanel\.identify/i,
      /MixpanelTelemetryProvider/,
      /mp\.comfy\.org/,
      /mixpanel-browser/,
      /mixpanel\.track\(/i
    ],
    failureTitle: 'Mixpanel references found in dist assets!',
    guidance: [
      'Mixpanel must be properly tree-shaken from OSS builds.',
      ...TELEMETRY_GUIDANCE
    ]
  },
  {
    id: 'posthog',
    label: 'PostHog',
    kind: 'text-patterns',
    patterns: [
      /posthog\.init/i,
      /posthog\.capture/i,
      /PostHogTelemetryProvider/,
      /ph\.comfy\.org/,
      /posthog-js/
    ],
    failureTitle: 'PostHog references found in dist assets!',
    guidance: ['PostHog must be properly tree-shaken from OSS builds.']
  },
  {
    id: 'datadog',
    label: 'Datadog RUM',
    kind: 'text-patterns',
    patterns: [
      /@datadog\/browser-rum/,
      /041a9897-5516-4b1f-a245-1a9aa6895488/,
      /pub7704486e5b64eb4ff6f62891cda45559/,
      /comfy-cloud-frontend/
    ],
    failureTitle: 'Datadog RUM references found in dist assets!',
    guidance: ['Datadog RUM must be properly tree-shaken from OSS builds.']
  },
  {
    id: 'customerio',
    label: 'Customer.io',
    kind: 'text-patterns',
    patterns: [
      /CustomerIoTelemetryProvider/,
      /@customerio\/cdp-analytics-browser/,
      /customerio-gist-web/,
      /cdp\.customer\.io/i,
      /Comfy\.CustomerIo/
    ],
    failureTitle: 'Customer.io references found in dist assets!',
    guidance: [
      'Customer.io must be properly tree-shaken from OSS builds.',
      ...TELEMETRY_GUIDANCE
    ]
  },
  {
    id: 'syft',
    label: 'Syft',
    kind: 'text-patterns',
    patterns: [/syft/i, /sy-d\.io/i],
    failureTitle: 'Syft references found in dist assets!',
    guidance: [
      'Syft must be properly tree-shaken from OSS builds.',
      ...TELEMETRY_GUIDANCE
    ]
  },
  {
    id: 'turnstile',
    label: 'Cloudflare Turnstile sitekey',
    kind: 'text-patterns',
    patterns: [
      /0x4AAAAAADnYZPVOpFCL_zeo/,
      /0x4AAAAAADnYY4_Q0qxHZ5a7/,
      /1x00000000000000000000AA/
    ],
    failureTitle: 'Cloudflare Turnstile sitekey found in dist assets!',
    guidance: [
      'The per-env Turnstile sitekeys are cloud-only and must be tree-shaken from OSS builds.',
      '1. Gate sitekey selection on the __DISTRIBUTION__ build define, not the runtime isCloud const',
      '2. See getTurnstileSiteKey() in src/platform/auth/config/turnstile.ts'
    ]
  }
] as const

export interface CheckMatch {
  checkId: string
  file: string
  detail: string
}

function walkFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name)
    return entry.isDirectory() ? walkFiles(fullPath) : [fullPath]
  })
}

function formatSnippet(
  content: string,
  index: number,
  matchLength: number
): string {
  const line = content.slice(0, index).split('\n').length
  const start = Math.max(0, index - 40)
  const end = Math.min(content.length, index + matchLength + 40)
  const excerpt = content.slice(start, end).replace(/\s+/g, ' ')
  return `line ${line}: ${excerpt}`
}

function resolveSelectedChecks(
  checkIds?: readonly string[]
): readonly DistCheck[] {
  if (!checkIds || checkIds.length === 0) return DIST_CHECKS
  return checkIds.map((id) => {
    const check = DIST_CHECKS.find((candidate) => candidate.id === id)
    if (!check) {
      throw new Error(`Unknown dist check: ${id}`)
    }
    return check
  })
}

function scanFontFiles(
  distDir: string,
  allFiles: readonly string[],
  check: DistCheck
): CheckMatch[] {
  const matches: CheckMatch[] = []
  for (const file of allFiles) {
    if (!FONT_EXTENSIONS.has(extname(file).toLowerCase())) continue
    const relPath = relative(distDir, file).replace(/\\/g, '/')
    if (check.patterns.some((pattern) => pattern.test(relPath))) {
      matches.push({ checkId: check.id, file: relPath, detail: relPath })
    }
  }
  return matches
}

function scanTextPatterns(
  scannedAssets: readonly { file: string; content: string }[],
  check: DistCheck
): CheckMatch[] {
  const matches: CheckMatch[] = []
  for (const asset of scannedAssets) {
    for (const pattern of check.patterns) {
      const hit = pattern.exec(asset.content)
      if (!hit) continue
      matches.push({
        checkId: check.id,
        file: asset.file,
        detail: formatSnippet(asset.content, hit.index, hit[0].length)
      })
    }
  }
  return matches
}

/** Runs one or all dist-inspection checks against a built output directory. */
export function scanDistDirectory(
  distDir: string,
  checkIds?: readonly string[]
): CheckMatch[] {
  if (!existsSync(distDir)) {
    throw new Error(`Dist directory does not exist: ${distDir}`)
  }

  const allFiles = walkFiles(distDir)
  if (allFiles.length === 0) {
    throw new Error(`Dist directory is empty: ${distDir}`)
  }

  const selectedChecks = resolveSelectedChecks(checkIds)
  const scannedAssets = allFiles
    .filter((file) => SCANNED_ASSET_EXTENSIONS.has(extname(file)))
    .map((file) => ({
      file: relative(distDir, file).replace(/\\/g, '/'),
      content: readFileSync(file, 'utf8')
    }))

  if (
    selectedChecks.some((check) => check.kind === 'text-patterns') &&
    scannedAssets.length === 0
  ) {
    throw new Error(`No .html or .js assets found in ${distDir}`)
  }

  return selectedChecks.flatMap((check) =>
    check.kind === 'font-files'
      ? scanFontFiles(distDir, allFiles, check)
      : scanTextPatterns(scannedAssets, check)
  )
}

function parseCliArgs(argv: readonly string[]): {
  distDir: string
  checkIds: string[]
} {
  const positional: string[] = []
  const checkIds: string[] = []
  for (const arg of argv) {
    if (arg.startsWith('--check=')) {
      checkIds.push(arg.slice('--check='.length))
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  return {
    distDir: positional[0] ?? 'dist',
    checkIds
  }
}

function runCli(): void {
  const { distDir, checkIds } = parseCliArgs(process.argv.slice(2))
  const targets =
    checkIds.length > 0 ? checkIds : DIST_CHECKS.map((check) => check.id)

  let failed = false
  for (const id of targets) {
    const check = DIST_CHECKS.find((candidate) => candidate.id === id)
    if (!check) {
      throw new Error(`Unknown dist check: ${id}`)
    }
    console.log(`🔍 Scanning ${distDir} for ${check.label} references...`)
    const matches = scanDistDirectory(distDir, [id])
    if (matches.length > 0) {
      failed = true
      console.error(`❌ ERROR: ${check.failureTitle}`)
      for (const match of matches) {
        console.error(`  ${match.file}: ${match.detail}`)
      }
      for (const line of check.guidance) {
        console.error(line)
      }
    } else {
      console.log(`✅ No ${check.label} references found`)
    }
  }

  if (failed) {
    process.exit(1)
  }
}

const entrypoint = process.argv.at(1)
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  runCli()
}
