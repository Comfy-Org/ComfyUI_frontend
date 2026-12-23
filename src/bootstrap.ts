if (__DISTRIBUTION__ === 'cloud') {
  const { initDatadogRum } = await import('@/platform/telemetry/initDatadogRum')
  await import('@/platform/telemetry/initErrorReporter')
  const { flushErrorReports, reportError } =
    await import('@comfyorg/telemetry/reportError')
  await initDatadogRum()
    .then(flushErrorReports)
    .catch((error: unknown) => {
      reportError(error, {
        errorType: 'datadog_rum_init_failed',
        surface: 'platform',
        level: 'warning',
        sentryMode: 'once_per_page',
      })
    })
}

try {
  await import('./main')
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

export {}
