#!/usr/bin/env node
/* global process */
/* global process */

import { readFileSync, writeFileSync } from 'node:fs'

const PACKAGE = '@comfyorg/comfy-multi-player'
const WORKSPACE_FILE = 'pnpm-workspace.yaml'

/**
 * @param {string[]} argv
 * @returns {{ spec: string | null | undefined, file: string | undefined }}
 */
function parseArgs(argv) {
  /** @type {{ spec: string | null, file: string }} */
  const args = { spec: null, file: WORKSPACE_FILE }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--spec') args.spec = argv[++i]
    else if (argv[i] === '--file') args.file = argv[++i]
  }
  return args
}

function fail(message) {
  process.stderr.write(`::error::${message}\n`)
  process.exit(1)
}

const { spec, file } = parseArgs(process.argv.slice(2))
if (!spec) fail('crdt-skew-override: --spec <tarball-url> is required')

const lines = readFileSync(file, 'utf8').split('\n')

function prependToTopLevelBlock(block, entry) {
  const at = lines.findIndex((line) => line.trimEnd() === `${block}:`)
  if (at === -1) {
    fail(
      `${file} has no top-level '${block}:' block; the skew alarm's override mechanism needs updating`,
    )
  }
  lines.splice(at + 1, 0, entry)
}

prependToTopLevelBlock('overrides', `  '${PACKAGE}': '${spec}'`)
prependToTopLevelBlock('allowBuilds', `  '${PACKAGE}@${spec}': true`)

writeFileSync(file, lines.join('\n'))
process.stdout.write(`${file}: ${PACKAGE} -> ${spec}\n`)
