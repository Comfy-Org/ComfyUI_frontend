import { billingWebTelemetry } from '@/telemetry/billingWebTelemetry'

export function trackedBillingEvents() {
  const track = vi
    .spyOn(billingWebTelemetry, 'trackBillingEvent')
    .mockImplementation(() => undefined)
  return () => track.mock.calls.map(([event]) => event)
}
