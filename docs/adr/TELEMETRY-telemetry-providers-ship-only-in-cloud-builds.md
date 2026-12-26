# ADR-TELEMETRY-telemetry-providers-ship-only-in-cloud-builds: Telemetry providers ship only in cloud builds

Date: 2026-12-05

## Status

Accepted

## Decision

The same frontend ships as the OSS PyPI package, the Desktop app and Cloud.
Only Cloud sends product analytics to vendors (PostHog, Mixpanel, GTM,
Impact, Customer.io, ClickHouse, Datadog RUM, Sentry). A runtime flag would
still ship the vendor SDKs and tracking calls to every local user.

`initTelemetry` and the cloud providers are imported only from cloud builds,
so they tree-shake out of OSS and Desktop bundles. The check is
`DISTRIBUTION=localhost pnpm build` and `DISTRIBUTION=desktop pnpm build`, each
followed by a grep of `dist/` excluding `*.map` for `initTelemetry`,
`MixpanelTelemetryProvider` and `PostHogTelemetryProvider`; nothing may match. `trackWorkflow*` and
`trackEvent` are not markers: the `useTelemetry()` call sites and the Desktop
host sink ship in every build. An unset `DISTRIBUTION` never selects
`desktop` and selects `cloud` when `DEV_SERVER_COMFYUI_URL` is a Cloud host.

## Considered Options

- Ship providers everywhere and gate them at runtime: tracking code reaches
  local installs, and a misread flag sends data.

## Consequences

Every new provider must keep the OSS build check clean. Desktop telemetry
goes through the host sink, not through these providers.
