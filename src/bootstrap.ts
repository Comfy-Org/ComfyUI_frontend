import {
  isPrototypeFrame,
  isPrototypeShell,
} from '@/prototypes/des1417/protoMode'

if (__DISTRIBUTION__ === 'cloud') {
  const { initDatadogRum } = await import('@/platform/telemetry/initDatadogRum')
  await import('@/platform/telemetry/initErrorReporter')
  const { flushErrorReports } = await import('@comfyorg/telemetry/reportError')
  await initDatadogRum()
    .then(flushErrorReports)
    .catch(() => {})
}

try {
  if (isPrototypeShell()) {
    await import('@/prototypes/des1417/shell/main')
  } else if (isPrototypeFrame()) {
    await import('@/prototypes/des1417/frame/main')
  } else {
    await import('./main')
  }
} catch (error) {
  try {
    const { reportError } = await import('@comfyorg/telemetry/reportError')
    reportError(error, {
      errorType: 'failure_initializing_app',
      surface: 'platform',
    })
  } catch (reporterFailure) {
    console.error(
      '[bootstrap] failed to report app initialization failure',
      error,
      reporterFailure,
    )
  }
}


