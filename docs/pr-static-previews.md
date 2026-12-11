# Static PR previews

A static PR preview is a cloud build of one commit of a ComfyUI_frontend PR,
served at `https://pr-<N>.fe.engcomfy.com` against shared **testcloud**. Use it
to click through a frontend change without running anything locally.

> Previews live at `https://pr-<N>.fe.engcomfy.com`, behind Cloudflare Access
> (FRONT-5207). The preview domain value is the sub-zone `fe.engcomfy.com`,
> never the bare `engcomfy.com`: `pr-<N>.engcomfy.com` and
> `fe-pr-<N>.engcomfy.com` already belong to the ephemeral environments.

## Decisions

Agreed by Luke, December 10, 2026. Where the earlier design report differs,
these win.

| Decision                             | Choice                                                                                                     |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Who gets a preview                   | Same-repo PRs opened by anyone in the Comfy-Org org. Fork PRs never get one, staff forks included.         |
| Draft PRs                            | Get previews.                                                                                              |
| The full-environment `preview` label | Kept as is; not renamed (yet).                                                                             |
| Preview domain                       | `fe.engcomfy.com`, hosts `pr-<N>.fe.engcomfy.com` (FRONT-5207, Dec 10, 2026). One variable per repository. |
| Build                                | Static, test leg only, uploaded to `gs://comfy-cloud-frontend-assets-test/versions/preview-<PR>-<sha>/`.   |
| Serving                              | testcloud nginx wildcard vhost `pr-<N>.fe.engcomfy.com`, behind Cloudflare Access.                         |

The gate never uses `author_association`, `pull_request_target` or
`workflow_run`. Most org members have private membership, so
`author_association` reads as `CONTRIBUTOR` for them.

## For PR authors

### Which PRs get one

A PR gets a preview when all of these hold:

- its branch is in `Comfy-Org/ComfyUI_frontend`, not a fork (a deleted fork
  counts as a fork);
- its author and the person who pushed are both allowed by the gate:
  Comfy-Org members when the membership App is configured, otherwise people
  with write access, plus any bots in the allowlist;
- previews are switched on (`PR_STATIC_PREVIEW_ENABLED`).

To get a preview for work in a fork, push the branch to the main repository
and open the PR from there.

### Finding the URL

Once the upload finishes, the PR shows it in two places:

- the **Static preview** section of the PR report comment:
  `Preview: https://pr-<N>.fe.engcomfy.com @ <sha7>`;
- a `preview/static` commit status on the head commit, whose **Details** link
  is the preview.

Every page carries a small `PR #<N> @ <sha7>` badge at the bottom, so you can
tell which build you are looking at. Sign in through Cloudflare Access with
your Comfy account first.

### Refreshing it

Push to the PR. Each push builds the new head; a build still running for an
older commit is cancelled. The preview host switches to the new build once its
upload completes, within about a minute. Until then you see the previous build,
and the badge tells you which one.

### When it goes away

- **Close or merge the PR.** The preview's files are deleted within minutes.
- **The reconcile job** (every 6 hours) deletes previews of PRs that are
  already closed, in case the close-time teardown was missed.
- **The bucket lifecycle rule** deletes every preview build about 14 days
  after upload, whatever the PR's state. Push again to rebuild an old one.

### Known limits

- **Shared testcloud.** A preview talks to testcloud's real API and data.
  Anything you create there is visible to everyone else using testcloud.
- **Sign in with your own test account.** Never use the shared smoke-test
  credentials in a preview.
- **Backend changes.** A preview is only the frontend. A PR that needs an
  unmerged cloud change looks broken until that change reaches testcloud.
- **Drafts get previews too**, so a draft's build is visible to anyone in the
  org who opens it.
- **Not production.** The build uses the test Firebase project and test
  configuration. It is not a release candidate.

### Static preview or the `preview` label

|               | Static preview                                            | `preview` / `preview-cpu` / `preview-gpu` label         |
| ------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| What you get  | This PR's frontend build, served against shared testcloud | A whole isolated cloud environment in its own namespace |
| URL           | `https://pr-<N>.fe.engcomfy.com`                          | `https://fe-pr-<N>.testenvs.comfy.org`                  |
| Start         | Automatic for eligible PRs                                | Add the label                                           |
| Data          | Shared testcloud                                          | Its own                                                 |
| Cost and time | One static build, minutes                                 | Full deploy, much longer                                |
| Removed       | On close or merge, by reconcile, or after 14 days         | When the label is removed or the PR closes              |

Use the label when the change needs its own backend or data, or a backend
change from a cloud PR. The two are independent; a PR can have both.

## Operations

### How it fits together

```mermaid
flowchart LR
  PR[Same-repo PR push] --> G[pr-static-preview.yaml<br/>gate + dispatch]
  G -- frontend-asset-build<br/>mode static --> C[cloud frontend-asset-predeploy.yml<br/>guard, build, upload]
  C --> B[(gs://comfy-cloud-frontend-assets-test<br/>versions/preview-N-sha/)]
  C -- preview/static status --> R[pr-static-preview-report.yaml<br/>PR report section]
  V[testcloud nginx vhost<br/>pr-N.domain] --> B
  X[PR closed] --> D[cloud-dispatch-cleanup.yaml] -- frontend-static-preview-cleanup --> T[cloud preview-reconcile.yml<br/>static-previews]
  T --> B
```

### Where each piece lives

| Piece                                                                  | Repository       | Location                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gate and dispatch                                                      | ComfyUI_frontend | .github/workflows/pr-static-preview.yaml and .github/actions/preview-gate (#25382, #25383)                                                                                                                                                                           |
| Teardown dispatch on close                                             | ComfyUI_frontend | `.github/workflows/cloud-dispatch-cleanup.yaml`, job `static-preview`                                                                                                                                                                                                |
| PR report section                                                      | ComfyUI_frontend | `.github/workflows/pr-static-preview-report.yaml`                                                                                                                                                                                                                    |
| Dispatch guard, static build, upload, status                           | cloud            | [`frontend-asset-predeploy.yml`](https://github.com/Comfy-Org/cloud/blob/main/.github/workflows/frontend-asset-predeploy.yml), jobs `guard` and `static-preview-*`                                                                                                   |
| Teardown and reconcile                                                 | cloud            | [`preview-reconcile.yml`](https://github.com/Comfy-Org/cloud/blob/main/.github/workflows/preview-reconcile.yml), job `static-previews`; [`static_preview_reconciler.py`](https://github.com/Comfy-Org/cloud/blob/main/scripts/testenvs/static_preview_reconciler.py) |
| nginx vhost and banner                                                 | cloud            | `infrastructure/argocd/apps/comfy-apps/charts/nginx-frontend/base/templates/_preview_vhost.tpl`, `previewVhost` in the test-v2 overlay                                                                                                                               |
| Gateway listener and route                                             | cloud            | `infrastructure/argocd/apps/comfy-apps/charts/cloud-ingress`, `previewGateway` in the test-v2 overlay                                                                                                                                                                |
| Upload service account and WIF provider                                | comfy-infra      | `terraform/gcp/comfy-cloud-dev/cicd/frontend_preview_upload_wif.tf` (`frontend-preview-uploader`)                                                                                                                                                                    |
| Bucket lifecycle rule (`versions/preview-`)                            | comfy-infra      | `terraform/gcp/comfy-cloud-dev/gcs/main.tf`; runbook [`frontend-asset-retention.md`](https://github.com/Comfy-Org/comfy-infra/blob/main/docs/runbooks/frontend-asset-retention.md)                                                                                   |
| DNS (`*.fe.engcomfy.com`), wildcard certificate, Cloudflare Access app | comfy-infra      | `zones/engcomfy-com`, certificate manager and zero-trust Terraform (FRONT-5215). Firebase already authorizes `engcomfy.com`                                                                                                                                          |

The upload service account can only write and delete under
`versions/preview-` in the test bucket, and only from the cloud repository's
`main` workflows named above. It cannot touch the staging or production
buckets.

### Settings

| Repository       | Name                                                  | Kind                                | Purpose                                                                                 |
| ---------------- | ----------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| ComfyUI_frontend | `PR_STATIC_PREVIEW_ENABLED`                           | variable                            | `true` turns dispatch on. The switch.                                                   |
| ComfyUI_frontend | `PR_STATIC_PREVIEW_DOMAIN`                            | variable                            | `fe.engcomfy.com`, for the report section. Unset means no section.                      |
| ComfyUI_frontend | `PR_STATIC_PREVIEW_STATUS_SENDER`                     | variable                            | The only login whose `preview/static` status is trusted, `cloud-code-bot[bot]`.         |
| ComfyUI_frontend | `PREVIEW_GATE_APP_ID`, `PREVIEW_GATE_APP_PRIVATE_KEY` | variable, secret                    | Optional org-membership check (`members:read`). Setting only one fails the gate closed. |
| ComfyUI_frontend | `PREVIEW_GATE_BOT_ALLOWLIST`                          | variable                            | Bot logins that may get previews. Unset means none.                                     |
| ComfyUI_frontend | `CLOUD_DISPATCH_TOKEN`                                | secret, `pr-preview` environment    | Sends the dispatches to cloud.                                                          |
| cloud            | `PREVIEW_DOMAIN`                                      | variable                            | `fe.engcomfy.com`, for the status.                                                      |
| cloud            | `PREVIEW_UPLOAD_SA`, `PREVIEW_WIF_PROVIDER`           | variables, `pr-preview` environment | The upload service account and its provider.                                            |

### Turning previews off

- **Stop new previews:** set `PR_STATIC_PREVIEW_ENABLED` on ComfyUI_frontend
  to anything but `true`. The gate still runs; dispatch is skipped.
- **Stop serving:** set `previewVhost.enabled` (nginx-frontend) and
  `previewGateway.enabled` (cloud-ingress) to `false` in the test-v2 overlays
  and sync. Preview hosts then stop resolving to a build.
- **Delete what exists:** run the cloud `Preview - Reconcile` workflow with
  `mode=scan` and `repo=Comfy-Org/ComfyUI_frontend` (add `dry_run=true` first
  to see what it would delete), or wait for the lifecycle rule.

The first enable and its full verification checklist are in the cloud runbook
[`frontend-static-pr-previews-enable.md`](https://github.com/Comfy-Org/cloud/blob/main/docs/runbooks/frontend-static-pr-previews-enable.md).

### Debugging a missing preview

Work down the chain and stop at the first step that is wrong.

1. **Was the PR eligible?** In the PR's checks, open the
   `PR: Static Preview Dispatch` run. A skipped `gate` job means a fork. A gate summary of
   `denied` names the reason (author, pusher or bot). A skipped `dispatch` with
   an allowed gate means `PR_STATIC_PREVIEW_ENABLED` is not `true`.
2. **Did cloud build it?**
   ```bash
   gh run list -R Comfy-Org/cloud --workflow frontend-asset-predeploy.yml --event repository_dispatch --limit 10
   ```
   A failed `guard` means the payload was refused. Its summary says why. A
   cancelled run means a newer push replaced it.
3. **Is it in the bucket?**
   ```bash
   gcloud storage ls "gs://comfy-cloud-frontend-assets-test/versions/preview-<N>-<sha>/"
   gcloud storage objects describe "gs://comfy-cloud-frontend-assets-test/versions/preview-<N>/latest" --format='value(custom_fields)'
   ```
   The host serves whatever sha the `latest` pointer names. A missing pointer
   gives "No preview build found".
4. **Did the PR get the link?**
   ```bash
   gh api "repos/Comfy-Org/ComfyUI_frontend/commits/<sha>/statuses" --jq '.[] | select(.context=="preview/static")'
   ```
   No status means cloud's `static-preview-status` job was skipped (cloud
   `PREVIEW_DOMAIN` unset) or failed. A status without a report section means
   `PR: Static Preview Report` skipped. Its notice says why: domain unset,
   sender mismatch, or the URL did not match the PR.
5. **Does the host answer?** A redirect to Cloudflare Access is expected. A
   403 after signing in means the Access header did not reach nginx. A 404
   means no pointer for that PR. Check the nginx-frontend pods' logs on
   test-v2.

Teardown problems: the `static-previews` job of `Preview - Reconcile` logs
every PR it checked and every prefix it deleted. A PR whose state GitHub
cannot report is kept and fails the run rather than being deleted.

## Security notes

- **Cross-site from comfy.org.** Previews live under `fe.engcomfy.com`, never
  under `comfy.org`. Their cookies and storage cannot reach `comfy.org`, and
  testcloud does not list them in CORS or trusted session origins. Each
  preview host gets its own testcloud session.
- **Same site as other engcomfy.com hosts.** `engcomfy.com` is not a public
  suffix, so a preview's JavaScript is same-site with every other
  `*.engcomfy.com` tool and environment. It can send them credentialed
  same-site requests and set `Domain=engcomfy.com` cookies. Services on
  engcomfy.com should refuse `Sec-Fetch-Site: same-site` writes.
- **Cloudflare Access** in front of every preview host limits it to Comfy
  accounts. The objects are in a private bucket, and nginx reads them with
  its own credentials.
- **Banner.** nginx injects `PR #<N> @ <sha7>` into every page, so a preview
  cannot pass for testcloud or production.
- **No secrets in the bundle.** The build is the public test configuration:
  the test Firebase project and public client keys, the same as testcloud.
  Workflow secrets stay in the workflows. Never add a secret to a frontend
  build-time variable.
- **Who can build.** Only same-repo branches, gated on the author and the
  pusher. Cloud re-checks every dispatch, so a preview dispatch can never
  target `main`, the staging or production buckets, or production CD.
- **No PR code with write tokens.** The report workflow runs from `main` on
  the commit status, checks out only `.github/actions`, and trusts a status
  only from the configured sender with a matching URL.
