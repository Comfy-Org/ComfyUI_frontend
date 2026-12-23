import { runCommand } from '../cli/run'

export function formatFile(filePath: string): boolean {
  const result = runCommand('pnpm', ['exec', 'oxfmt', filePath], {
    stdio: 'ignore',
  })
  return result.status === 0
}
