# ADR-AGENT-SURVEY-agent-score-question-inside-the-open-panel: Agent score question inside the open panel

Date: 2026-12-15

## Status

Accepted

## Context

The Agent's 0-10 "would you recommend" score came from the feedback
Typeform. People open that form when something went wrong, so the score
mostly measured complaints (45 answers since 2026-11-04, NPS -64, many from
first-time users annoyed that the panel opened by itself). The product owner
chose a separate, sampled score question shown to people who actually use
the Agent, in place of a sampled Typeform pop-up.

## Decision

- An inline card in the open Agent panel, above the composer: 0-10 buttons,
  then an optional "main reason" box and Send. It never opens the panel and
  is hidden while a turn runs or is being sent.
- Who sees it: after 3 finished Agent turns in this browser profile, 1 in 5
  profiles (one stored roll, so a person is either in or out), at most once
  per 90 days. The 90 days and a fresh turn count start when it is shown, so
  dismissing it does not bring it back sooner. Without persistent local
  storage it never shows.
- Telemetry reuses the existing PostHog API-survey events (`survey shown`,
  `survey sent`, `survey dismissed`) with `$survey_id` `agent-panel-nps` and
  `$survey_response_score` / `$survey_response_reason`. Cloud sends them
  through the PostHog provider; Desktop through the host telemetry bridge,
  which now forwards in-app survey events too. One helper builds the
  properties for both.

## Alternatives considered

- Sampled Typeform pop-up. Rejected: an external form over the canvas is a
  bigger interruption, and the panel auto-open complaints were about exactly
  that kind of surprise.
- Holding the pushed-message slot (ADR-MESSAGING-ARBITER-floating-surveys-hold-the-pushed-slot). Not used:
  the card is not a floating push; it only renders inside a panel the person
  already has open, like the other composer notices.
- Excluding everyone who ever closed the panel. Rejected: nearly every
  regular user closes the panel at some point; three finished turns already
  keep out people who declined the Agent.
- A remote-config survey id (as the cancellation survey uses). Not needed
  yet: Desktop does not read Cloud remote config, and a fixed id works on both.

## Consequences

The score now samples real users on both Cloud and Desktop with one event
shape. The NPS question can leave the feedback Typeform once this ships.
A PostHog survey object with id `agent-panel-nps` is optional; without it
the events still chart by `$survey_id`.
