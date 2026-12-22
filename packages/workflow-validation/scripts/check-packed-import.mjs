// Packs the package, installs the tarball in an empty project, and imports it,
// so unresolved specifiers in the emitted ESM fail here instead of for consumers.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const packageDir = new URL('..', import.meta.url).pathname
const workDir = mkdtempSync(join(tmpdir(), 'workflow-validation-pack-'))

try {
  const packDir = join(workDir, 'pack')
  const consumerDir = join(workDir, 'consumer')
  execFileSync('pnpm', ['pack', '--pack-destination', packDir], {
    cwd: packageDir,
    stdio: 'inherit'
  })
  const tarball = execFileSync('ls', [packDir], { encoding: 'utf8' }).trim()
  execFileSync('mkdir', ['-p', consumerDir])
  writeFileSync(
    join(consumerDir, 'package.json'),
    JSON.stringify({ private: true, type: 'module' })
  )
  execFileSync(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', join(packDir, tarball)],
    { cwd: consumerDir, stdio: 'inherit' }
  )
  writeFileSync(
    join(consumerDir, 'check.mjs'),
    `import { describeTopologyError, validateLinkTopology } from '@comfyorg/workflow-validation'
import pkg from '@comfyorg/workflow-validation/package.json' with { type: 'json' }
if (typeof validateLinkTopology !== 'function' || typeof describeTopologyError !== 'function') throw new Error('missing exports')
if (pkg.name !== '@comfyorg/workflow-validation') throw new Error('package.json export')
`
  )
  execFileSync('node', ['check.mjs'], { cwd: consumerDir, stdio: 'inherit' })
  console.warn('packed consumer import ok')
} finally {
  rmSync(workDir, { recursive: true, force: true })
}
