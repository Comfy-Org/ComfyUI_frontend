# Numeric and date formatting notes

Constraints that code in the `value-formatting` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Date parsing

- `parseIsoDateSafe` normalizes fractional seconds to milliseconds before parsing, because some `Date` parsers reject fractions that are not exactly three digits (`10:04:55.6Z`, `10:04:55.6513Z`).
