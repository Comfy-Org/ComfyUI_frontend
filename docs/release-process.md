# Release Process

## Bump Types

All releases use `release-version-bump.yaml`. Effects differ by bump type:

| Bump       | Target     | Creates branches?          | GitHub release               |
| ---------- | ---------- | -------------------------- | ---------------------------- |
| Minor      | `main`     | `core/` for previous minor | Published, "latest"          |
| Patch      | `main`     | No                         | Published, "latest"          |
| Patch      | `core/X.Y` | No                         | **Draft** (uncheck "latest") |
| Prerelease | any        | No                         | Draft + prerelease           |

## Generated API types on release branches

Never hand-edit files under `packages/ingest-types/src`, including in a
backport. The Cloud repository owns the source OpenAPI contract and generates
the frontend package. A release branch must accept that generated contract
or a newer one; unrelated generated changes are expected when a release line
has fallen behind.

If a backport needs a generated type, update the Cloud OpenAPI source and use
the typegen automation. Do not copy or recreate one declaration in a generated
file.

**Minor bump** (e.g. 1.41→1.42): creates `core/1.41` for the previous minor,
branched from the commit _before_ the bump. Nightly patch
bumps on `main` are convenience snapshots — no branches created.

Minor bumps are manual: dispatch `release-version-bump.yaml` with
`version_type: minor` on `main`. Merging the resulting `version-bump-*` PR
triggers `release-branch-create.yaml`, which cuts the `core/` branch. The only
scheduled bump is the nightly `0 0 * * *` cron, which is always a **patch**
labelled `nightly-bump`; the stale-PR closer only closes bot PRs with that
label.

**Patch on `core/X.Y`**: publishes a hotfix draft release. Must not be marked
"latest" so `main` stays current.

### Dual-homed commits

When a minor bump happens, unreleased commits appear in both places:

```
v1.40.1 ── A ── B ── C ── [bump to 1.41.0]
                │
                └── core/1.40
```

A, B, C become v1.41.0 on `main` AND sit on `core/1.40` (where they could
later ship as v1.40.2). Same commits, no divergence — the branch just prevents
1.41+ features from mixing in so ComfyUI can stay on 1.40.x.

## Backporting

Cloud uses continuous delivery from `main`; numbered cloud release branches
are retired. Core backports remain available for the current ComfyUI frontend
pin, upcoming release lines, and previous lines within the 72-hour rollback
window. Older lines are frozen. See
[the core backport policy](adr/RELEASES-core-backports-follow-the-consumer-pin.md).

Add `needs-backport` before or after merging a PR to `main`. The workflow
tries to cherry-pick the fix to every eligible core branch. Close a generated
PR if that branch doesn't need the fix. If a cherry-pick conflicts, the
workflow comments on the original PR. Resolve the conflict by hand only if
the branch needs the fix.

To retry, run **PR Backport** with the merged PR number. Manual dispatch
uses the same branch policy and doesn't require a label. Normal runs skip
generated PRs that are open, merged, or closed. `force_rerun` bypasses these
checks. To backport to just one branch, cherry-pick there by hand.

### Desktop partner-node token backports (FRONT-3925)

[Frontend PR #23229](https://github.com/Comfy-Org/ComfyUI_frontend/pull/23229)
adds the optional Desktop `Auth.getPartnerNodeToken(workspaceId)` path. Track
its backports to `core/1.58`, `core/1.59` and `core/1.60` here. Local Desktop
views load the frontend pinned by ComfyUI, so a standalone frontend release
does not establish that Desktop users have the change.

The fallback depends on whether the Desktop session stayed the same:

| Queue-time result                                                      | Credential queued                                                      |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Desktop returns a partner-node token for the unchanged session         | Desktop's token, without a frontend mint                               |
| Bridge method is missing, rejects or returns `null`; session unchanged | Frontend mint result, or the original workspace token if minting fails |
| Account or workspace changes during the bridge lookup or fallback mint | Original workspace token; discard the asynchronous result              |

The session-change guard also applies to older Desktop builds without the
bridge method. Returning the original token preserves the prompt's original
credential; it does not obtain a replacement account's credential or guarantee
that the original token is still valid. Cloud, Firebase sign-in and the flag-off
paths retain their existing behavior.

The [before/after comparison](https://github.com/Comfy-Org/ComfyUI_frontend/pull/23229#issuecomment-6860320532)
records a mocked Desktop bridge and simulated expiry. It shows the bridge token
being queued without a frontend mint and the workflow rendering its text
preview. It does not establish a live partner-node run, native Desktop bridge
integration or Windows behavior. The PR also records a local cross-repository
fixture run with a real 17-minute wait; that is separate from a live service
check.

Record the backport PR, released frontend version, ComfyUI version and its
frontend pin, Desktop version/commit, OS, and a link to the live run evidence
for each line. All live checks below remain pending; fixture results do not
complete them.

| Target      | Backport / released frontend | ComfyUI pin / Desktop build / OS | Live partner-node evidence |
| ----------- | ---------------------------- | -------------------------------- | -------------------------- |
| `core/1.58` | Pending                      | Pending                          | Pending                    |
| `core/1.59` | Pending                      | Pending                          | Pending                    |
| `core/1.60` | Pending                      | Pending                          | Pending                    |

For each backport, use a Desktop build containing
[Comfy-Desktop PR #1983](https://github.com/Comfy-Org/Comfy-Desktop/pull/1983)
and the ComfyUI installation that actually pins that backport:

1. Sign in through Desktop and run a real partner-node workflow with the partner-node token flag enabled. Record sanitized evidence that the Desktop bridge returned the queued token and that no frontend mint occurred.
2. Keep the job running or polling past the workspace token's actual expiry. Record a partner-node request that executes after that expiry without the partner-node sign-in error, and record job completion separately. Do not substitute a mocked bridge or simulated expiry.
3. Verify ComfyUI's partner-token renewal against the live service during a sufficiently long run, and record the outcome separately from job completion.
4. Record missing platform coverage explicitly, including Windows if only macOS was exercised. Include timestamps and sanitized outcomes without token values.

Track removal of the temporary Cloud mint exception separately; a merged
backport or a fixture run alone does not prove the frontend and Desktop changes
have reached users. See the dependency and rollout notes in PR #23229.

## Release Sheriff Assignment

The active responder on the **Frontend Team – Oncall Schedule** in Datadog
owns release work. Datadog shift overrides also apply to release assignment.

`pr-assign-release-sheriff.yaml` assigns the release sheriff to any
open PR that has no assignee and is either:

- a backport (label `backport`, or a `[backport ...]` title);
- a release version bump (label `Release`, or a `version-bump-<version>`
  branch);
- opened by automation — `dependabot`, `comfy-pr-bot`, or `cloud-code-bot`.

It also requests their review, since backport merges are gated on an approval.
Existing assignees and review requests are never overwritten.

Both halves are **verified, not assumed**. GitHub drops an assignee who lacks
push access and still answers `201`, and rejects a review request for a
non-collaborator with `422`, so the job reads the assignee list back and checks
the review request succeeded. Either failure marks the run degraded and exits
non-zero rather than reporting a PR as owned when it is not — an unassigned
backport with no requested reviewer never reaches the approval
`backport-auto-merge.yaml` waits for.

When the sheriff authored the PR, GitHub requires a different reviewer. The
workflow requests `backupReviewer` from `.github/release-sheriff.json`. When the
configured backup is the active sheriff, it requests the next scheduled
sheriff. If neither is a distinct GitHub user, the run fails with a configuration
error.

Automation-authored PRs are included because nobody feels addressed by what a
robot opens: they accumulated unassigned for weeks. Note these are matched by
author rather than by content, so a dependency bump counts as sheriff work.

It runs on PR events and hourly. Bot PRs are picked up by the hourly sweep
rather than on open — the `pull_request_target` gate matches labels, titles and
branches, and teaching it about bot logins would duplicate the author list in a
second syntax (the webhook says `dependabot[bot]` where `gh` says
`app/dependabot`), which would drift.

Configure `DATADOG_API_KEY` and `DATADOG_APP_KEY` as repository secrets. The
application key needs Datadog's `on_call_read` permission. Sync the `RELEASE_SHERIFF_DIRECTORY` secret from
`rosters/release-sheriff-directory.json` in `Comfy-Org/github-workflows-ops`.
Every scheduled member needs a mapped GitHub login with write access to this
repository. Add their mapping before their first shift.

Both the PR assignment and monthly corpus-pin workflows use the same lookup.
A missing or ambiguous current responder, a missing GitHub mapping, or a
failed Datadog request stops the workflow and reports the cause. After
configuring the secrets, run **PR: Assign Release Sheriff** from
`main` and check the active login in the run summary.

### Failure alerting

A failed run also posts to **#frontend-releases** with the reason, because a
failing scheduled workflow otherwise only notifies whoever last pushed to
`main` — in practice nobody, which is how the placeholder config survived for
weeks. Needs the `SLACK_BOT_TOKEN` secret; the post is `continue-on-error`, so
Slack being down never masks the underlying result.

It alerts on the **transition** into failure, not on every failing run: the job
runs hourly, so a lasting breakage would otherwise post around the clock until
someone fixed it, and a channel that cries wolf gets muted.

The check walks recent **scheduled** runs and reads the conclusion of the
`Assign release sheriff` **step**, not of the run. A run that died in checkout
failed without ever reaching the sheriff, and treating that as "already
alerted" would swallow the next real failure. Scheduled runs are used because
the `pull_request_target` gate skips most other runs, so they are the ones
dense in runs that decided anything. If the check itself cannot run it fails
open and alerts, since a duplicate beats a silence.

Only scheduled runs **alert**, for the same reason: a run can recognise a
duplicate only within the history it reads, so the runs that post have to be
the runs that get read back. While the two sets differed, every PR-triggered
failure was invisible to every other one — five posts in nine minutes when a
rotation member turned up without a GitHub login. PR-triggered runs still go
red on the PR itself; the alert rides the hourly sweep instead, so a new
breakage is announced within the hour rather than on the spot.

### Editing schedule tags

To change a GitHub login, edit the roster above. For rotation changes, use the
Datadog UI. The following procedure changes only the schedule's tags. Datadog
replaces the entire schedule on PUT, so an omitted layer or member can remove
someone from the rotation.

Ask a Datadog organization administrator for a separate local
`DATADOG_WRITE_APP_KEY` with `on_call_write`. Keep the workflow key read-only.
Export the local write key and both read credentials above. Set `EDITOR` to one
executable that waits for the edit to finish. Save this script outside the
repository and run it with Bash.

Coordinate a freeze with other schedule administrators through verification.
The final read detects earlier changes, but another write between that read
and the PUT can still be lost. Check both lists before confirming. An empty
list clears every tag.

```bash
set -euo pipefail
umask 077

BASE=https://api.us5.datadoghq.com/api/v2/on-call/schedules
SCHEDULE_ID=f3258942-c040-4c33-8228-63a03e9092d6
WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/release-sheriff.XXXXXX")
trap 'rm -rf "$WORK_DIR"' EXIT
READ_CONFIG="$WORK_DIR/read.curl"
WRITE_CONFIG="$WORK_DIR/write.curl"
PUT_FILTER="$WORK_DIR/to-put.jq"
printf 'header = "DD-API-KEY: %s"\nheader = "DD-APPLICATION-KEY: %s"\n' \
  "$DATADOG_API_KEY" "$DATADOG_APP_KEY" >"$READ_CONFIG"
printf 'header = "DD-API-KEY: %s"\nheader = "DD-APPLICATION-KEY: %s"\n' \
  "$DATADOG_API_KEY" "$DATADOG_WRITE_APP_KEY" >"$WRITE_CONFIG"

read -r -p 'Confirm a schedule change freeze is active? [y/N] ' CONFIRM_FREEZE
test "$CONFIRM_FREEZE" = y

cat >"$PUT_FILTER" <<'JQ'
  def included($response; $type; $id):
    [$response.included[] | select(.type == $type and .id == $id)]
    | if length == 1 then .[0]
      else error("expected exactly one included \($type) resource with id \($id)")
      end;

  . as $response
  | .data as $schedule
  | {
      data: {
        id: $schedule.id,
        type: $schedule.type,
        attributes: (
          $schedule.attributes
          | .layers = [
              $schedule.relationships.layers.data[] as $layer_ref
              | included($response; "layers"; $layer_ref.id)
              | . as $layer
              | $layer.attributes + {
                  id: $layer.id,
                  members: [
                    $layer.relationships.members.data[] as $member_ref
                    | included($response; "members"; $member_ref.id)
                    | .relationships.user.data.id as $user_id
                    | if ($user_id | type == "string" and length > 0)
                      then {user: {id: $user_id}}
                      else error("member \($member_ref.id) has no user id")
                      end
                  ]
                }
            ]
        ),
        relationships: {teams: $schedule.relationships.teams}
      }
    }
JQ

curl --fail-with-body -sS --config "$READ_CONFIG" \
  "$BASE/$SCHEDULE_ID?include=teams,layers,layers.members,layers.members.user" \
  --output "$WORK_DIR/schedule.response.original.json"
jq -e -f "$PUT_FILTER" "$WORK_DIR/schedule.response.original.json" \
  >"$WORK_DIR/schedule.put.original.json"
cp "$WORK_DIR/schedule.put.original.json" \
  "$WORK_DIR/schedule.put.edited.json"
"${EDITOR:?Set EDITOR to one blocking executable path}" \
  "$WORK_DIR/schedule.put.edited.json"

jq -e '.data.attributes.tags | type == "array" and all(.[]; type == "string")' \
  "$WORK_DIR/schedule.put.edited.json" >/dev/null
jq -s '{before: .[0].data.attributes.tags, after: .[1].data.attributes.tags}' \
  "$WORK_DIR/schedule.put.original.json" "$WORK_DIR/schedule.put.edited.json"
read -r -p 'Replace the complete tag list as shown? [y/N] ' CONFIRM_TAGS
test "$CONFIRM_TAGS" = y

curl --fail-with-body -sS --config "$READ_CONFIG" \
  "$BASE/$SCHEDULE_ID?include=teams,layers,layers.members,layers.members.user" \
  --output "$WORK_DIR/schedule.response.latest.json"
jq -e -f "$PUT_FILTER" "$WORK_DIR/schedule.response.latest.json" \
  >"$WORK_DIR/schedule.put.latest.json"
diff -u "$WORK_DIR/schedule.put.original.json" \
  "$WORK_DIR/schedule.put.latest.json"
jq -es 'map(del(.data.attributes.tags)) | length == 2 and .[0] == .[1]' \
  "$WORK_DIR/schedule.put.original.json" "$WORK_DIR/schedule.put.edited.json" >/dev/null

# Keep only the original payload outside the temporary credentials directory.
RECOVERY=$(mktemp -d "$HOME/release-sheriff.XXXXXX")
cp "$WORK_DIR/schedule.put.original.json" "$RECOVERY/original.json"
printf 'Recovery copy: %s/original.json\n' "$RECOVERY" >&2

curl --fail-with-body -sS -X PUT --config "$WRITE_CONFIG" \
  -H 'Content-Type: application/json' \
  "$BASE/$SCHEDULE_ID" -d @"$WORK_DIR/schedule.put.edited.json"
curl --fail-with-body -sS --config "$READ_CONFIG" \
  "$BASE/$SCHEDULE_ID?include=teams,layers,layers.members,layers.members.user" \
  --output "$WORK_DIR/schedule.response.verified.json"
jq -e -f "$PUT_FILTER" "$WORK_DIR/schedule.response.verified.json" \
  >"$WORK_DIR/schedule.put.verified.json"
jq -es 'map(.data.attributes.tags |= (map(ascii_downcase) | sort))
  | length == 2 and .[0] == .[1]' \
  "$WORK_DIR/schedule.put.edited.json" "$WORK_DIR/schedule.put.verified.json" >/dev/null
rm "$RECOVERY/original.json"
rmdir "$RECOVERY"
```

If the write or verification fails, keep the freeze in place. The script prints
the private recovery path before writing and removes the copy only after a
successful comparison. The exit trap removes temporary credentials separately.

Fetch the schedule again with the same includes and convert it with the same
jq filter. Compare it with the saved payload. If the original is already in
place, no restore is needed. If only tags changed, rerun the script and copy
the original tag list into the fresh edit. If any other field changed, reconcile
it with the schedule administrators before restoring layers or members in the
UI. Never replay a stale full replacement over someone else's changes. Verify
the restored schedule against the agreed values, then remove the retained
copy and lift the freeze.

## Publishing

`release-draft-create.yaml` runs whenever a PR targeting `main` or `core/*`
that touches `package.json` closes. It publishes to GitHub Releases
(`dist.zip` and `dist-desktop.zip`) and npm (`@comfyorg/comfyui-frontend-types`)
only when the PR merged, carries the `Release` label, and changed `version` in
`package.json`; any other run publishes nothing. Only PRs labelled
`nightly-bump` build with the nightly channel; every other release builds
stable. `release-recover-tag.yaml` builds stable by default, so recovering a
`nightly-bump` release needs `release_channel=nightly`.

Stable PyPI versions of `comfyui-frontend-package` are published only by
`release-weekly-comfyui.yaml`, for the version each run targets
(`release-pypi-dev.yaml` publishes `.devN` builds from the ref it is
dispatched on, normally `main`). A patch
released through a `Release` PR on any other line is on GitHub Releases but not
on PyPI until that workflow runs for it.

## Weekly ComfyUI Integration

`release-weekly-comfyui.yaml` runs every Monday — if the next `core/`
branch has unreleased commits, it triggers a patch bump and drafts a PR to
`Comfy-Org/ComfyUI` updating `requirements.txt`. If PyPI does not serve the
new version within 15 minutes of publishing, the run fails and opens no PR;
rerun it once the version is installable.

Every run reuses one branch and PR (`automation/comfyui-frontend-bump`). If
ComfyUI master, or that PR while it is still open, already pins a newer
frontend than the run's target, the run leaves it unchanged rather than
downgrading it, so a patch on an older line never replaces a pending bump to a
newer minor. If master already pins the target and the open bump PR does not
pin anything newer, the run closes that PR, since merging it could only
downgrade or do nothing.

## Workflows

| Workflow                         | Purpose                                        |
| -------------------------------- | ---------------------------------------------- |
| `release-version-bump.yaml`      | Bump version, create Release PR                |
| `release-draft-create.yaml`      | Build + publish to GitHub Releases/npm         |
| `release-branch-create.yaml`     | Create `core/` branches (minor/major)          |
| `release-weekly-comfyui.yaml`    | Auto-patch, PyPI publish, ComfyUI pin PR       |
| `pr-backport.yaml`               | Cherry-pick fixes to stable branches           |
| `pr-assign-release-sheriff.yaml` | Assign the sheriff to backport/release/bot PRs |
