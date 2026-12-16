# Starter prompt personalization V2 dashboard

[PM-2334](https://linear.app/comfyorg/issue/PM-2334) delivers an inactive selector. The panel still renders the existing Cloud prompts. The reporter has no panel caller in this change. Merging it alone will produce no V2 render events. The November decision dates have passed without a launch. Schedule a new read after a deployed caller and a verified event.

## Validate the event before building the dashboard

Use PostHog project 204330 and event `app:agent_starter_prompt_personalized`. Keep employee overrides separate from ordinary traffic. Neither source represents an experiment assignment.

| Field                                       | Expected values and interpretation                                        |
| ------------------------------------------- | ------------------------------------------------------------------------- |
| `assignment_source`                         | `inactive` for ordinary traffic or `qa-override` for an employee override |
| `strategy`                                  | `static`, `profile`, `canvas` or `profile_canvas`                         |
| `profile_source`                            | Count `unavailable` separately from readable survey answers               |
| `canvas_presence`                           | `empty` or `present` according to whether the graph has nodes             |
| `personalization_applied`                   | True only when resolved copy differs from the translated static baseline  |
| `locale`, `catalog_version`, `prompt_count` | Group by locale and version and check for missing or truncated sets       |

The reporter sends each distinct payload once per reporter instance. Returning to a previously seen payload does not count as another render. Treat the event as evidence of a distinct prompt set, never as a count of panel opens.

## QA after panel integration

1. Open the panel with no override. Verify static copy, `inactive`, `static` and `personalization_applied=false`.
2. In a signed-in employee session, try `?ff=agent-starter-prompt-personalization:profile`, then `canvas` and `profile_canvas`. Verify `qa-override` and the requested strategy. Clear the session override with `?ff=`.
3. Repeat with missing survey answers and an empty graph. Check the fallback copy and the recorded signal values. A selected strategy can still produce static text.
4. Check the render, click and send events for absence of `$feature/agent-starter-prompt-personalization`. Verify that selecting a chip fills the composer and only Send posts the message.

## Dashboard reads

- Count distinct sessions with a render among sessions with a panel open. Break down signal availability by profile source and canvas presence.
- Compare the share of distinct sets with changed copy by strategy, locale and catalog version. Investigate changed copy in inactive traffic.
- For a selection funnel, require a render followed by `app:agent_starter_prompt_clicked` and then `app:agent_message_sent` in the same session. A message alone cannot establish prompt selection.
- Defer treatment comparisons until assignment and exposure tracking ship and have been verified. Exclude QA traffic from that read.
