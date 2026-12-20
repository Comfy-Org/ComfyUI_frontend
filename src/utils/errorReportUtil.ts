import type { ISerialisedGraph } from '@/lib/litegraph/src/litegraph'
import type { SystemStats } from '@comfyorg/api-client/types'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'

import {
  sanitizeArgv,
  sanitizeDiagnosticText,
  sanitizeSecrets,
} from '@/platform/telemetry/redact'

import { reportError } from '@comfyorg/telemetry/reportError'

import { fence, truncate } from './diagnosticReportFormat'

export interface ErrorReportData {
  exceptionType: string
  exceptionMessage: string
  systemStats: SystemStats | null
  serverLogs: unknown
  workflow: ISerialisedGraph | null

  displayMessage?: string
  traceback?: string
  nodeId?: SerializedNodeId
  nodeType?: string
}

const MAX_JSON_LENGTH = 20000
const MAX_LOG_CHARS = 40000
const MAX_SECTION_CHARS = 60000

const SOURCE_UNAVAILABLE = '_Source unavailable._'

type ReportSource = 'workflow' | 'system' | 'logs' | 'stack' | 'devices'

function renderSource(source: ReportSource, render: () => string): string {
  try {
    return render()
  } catch {
    reportError(
      new Error(`Could not render diagnostic report section: ${source}`),
      {
        surface: 'platform',
        errorType: 'error_rendering_diagnostic_report_source',
      },
    )
    return SOURCE_UNAVAILABLE
  }
}

function redactText(value: string): string {
  return String(sanitizeSecrets(value))
}

export function generateErrorReport(error: ErrorReportData): string {
  const workflow = renderSource('workflow', () => {
    if (!error.workflow) return SOURCE_UNAVAILABLE
    const serialized = JSON.stringify(sanitizeSecrets(error.workflow))
    return fence(
      'json',
      serialized.length > MAX_JSON_LENGTH
        ? 'Workflow too large. Please manually upload the workflow from local file system.'
        : serialized,
    )
  })
  const system = renderSource('system', () => {
    if (!error.systemStats) return SOURCE_UNAVAILABLE
    const { system } = error.systemStats
    return `- **ComfyUI Version:** ${redactText(system.comfyui_version)}
- **Arguments:** ${sanitizeArgv(system.argv)}
- **OS:** ${redactText(system.os)}
- **Python Version:** ${redactText(system.python_version)}
- **Embedded Python:** ${system.embedded_python}
- **PyTorch Version:** ${redactText(system.pytorch_version)}`
  })
  const logs = renderSource('logs', () => {
    const rawLogs = error.serverLogs
    const body =
      typeof rawLogs === 'string'
        ? rawLogs
        : JSON.stringify(sanitizeSecrets(rawLogs), null, 2)
    return fence('text', truncate(body, MAX_LOG_CHARS))
  })
  const stack = renderSource('stack', () =>
    fence(
      'text',
      truncate(
        sanitizeDiagnosticText(error.traceback || 'No stack trace available'),
        MAX_SECTION_CHARS,
      ),
    ),
  )

  const explanation =
    error.displayMessage && error.displayMessage !== error.exceptionMessage
      ? `
- **Explanation:** ${sanitizeDiagnosticText(error.displayMessage)}`
      : ''

  return `
# ComfyUI Error Report
## Error Details
- **Node ID:** ${redactText(String(error.nodeId ?? '')) || 'N/A'}
- **Node Type:** ${redactText(error.nodeType || '') || 'N/A'}
- **Exception Type:** ${redactText(error.exceptionType || '') || 'N/A'}
- **Exception Message:** ${sanitizeDiagnosticText(error.exceptionMessage || '') || 'N/A'}${explanation}
## Stack Trace
${stack}
## System Information
${system}
## Devices
${renderSource(
  'devices',
  () =>
    error.systemStats?.devices
      .map(
        (device) => `
- **Name:** ${redactText(device.name)}
  - **Type:** ${redactText(device.type)}
  - **VRAM Total:** ${device.vram_total}
  - **VRAM Free:** ${device.vram_free}
  - **Torch VRAM Total:** ${device.torch_vram_total}
  - **Torch VRAM Free:** ${device.torch_vram_free}
`,
      )
      .join('\n') ?? SOURCE_UNAVAILABLE,
)}
## Logs
${logs}
## Attached Workflow
Please make sure that workflow does not contain any sensitive information such as API keys or passwords.
${workflow}

## Additional Context
(Please add any additional context or steps to reproduce the error here)
`
}
