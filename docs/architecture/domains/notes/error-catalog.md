# Error message catalog notes

Constraints that code in the `error-catalog` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Resolution and matching

- `catalogIds` holds front-end catalog ids only for errors that combine several sources or do not map one-to-one to an API error type. A simple validation mapping keeps the API error type as its identity and stays in `validationErrorResolver`. This is how this repo reads ADR-ERROR-CATALOG-one-catalog-id-for-every-run-error-surface's single source of identity.
- `accountPreconditionRouting` treats sign-in, subscription and credit refusals as gating states. Each opens its own modal and is left out of the error panel and the error count.
- Resolvers keep the raw API message and details as fallbacks for when no catalog key exists. The `catalogI18n` helpers stay inside the catalog folder, so UI code only consumes resolved display fields and never formats raw catalog keys itself.
- Runtime errors share generic exception labels, so `runtimeErrorMatcher` matches on narrow, stable messages, exactly or by prefix where possible. A few signatures, such as GPU out-of-memory and content rejection, use `message.includes` and can match text anywhere in the message.
- `runtimeErrorMatcher` rules are ordered and the first match wins. New rules go in priority order, with narrow user-actionable signatures before broad fallbacks, and they stay narrow. Messages that embed a validation response body are left to the more specific parser.
- Image-not-loaded uses the same `custom_validation_failed` type as other validation failures. `validationErrorResolver` matches it with its own rule, which also keeps it on the default copy keys instead of the raw-details variant.
