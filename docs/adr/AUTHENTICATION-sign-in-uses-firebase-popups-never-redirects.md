# ADR-AUTHENTICATION-sign-in-uses-firebase-popups-never-redirects: Sign-in uses Firebase popups, never redirects

Date: 2026-12-05

## Status

Accepted

## Decision

The `@comfyorg/account-core/firebase` entry, shared by the cloud app, comfy.org, platform and billing-web, signs in with `signInWithPopup` only. Firebase's redirect flow loads a helper on a cross-origin auth domain, and Safari's Intelligent Tracking Prevention breaks the storage that flow relies on, so redirect sign-in fails for a large share of users. Popups keep the sign-in on the host origin.

The cost is popup handling: the entry watches the popup so a closed window is reported at once instead of after Firebase's 8-10 s wait, keys attempts by the provider object because Firebase still opens a window for an operation it already cancelled, and supplies the popup resolver that `initializeAuth` does not wire. Embedded app browsers block Google's popup, so hosts show a notice there.

## Considered Options

- `signInWithRedirect`: no popup blockers, but broken under Safari ITP for cross-origin helper domains.

## Consequences

Hosts must not add a redirect sign-in path. Firebase upgrades must keep the popup watch's contract test green before shipping.
