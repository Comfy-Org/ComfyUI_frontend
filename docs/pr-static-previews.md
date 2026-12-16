# Static PR previews

A static PR preview is a cloud build of one commit of a ComfyUI_frontend PR,
served at `https://pr-<N>.fe.engcomfy.com` against shared **testcloud**. Use it
to click through a frontend change without running anything locally.

> Previews live at `https://pr-<N>.fe.engcomfy.com`, behind Cloudflare Access
> (FRONT-5207). The preview domain value is the sub-zone `fe.engcomfy.com`,
> never the bare `engcomfy.com`: `pr-<N>.engcomfy.com` and
> `fe-pr-<N>.engcomfy.com` already belong to the ephemeral environments.

## For PR authors

### Which PRs get one

A PR gets a preview when all of these hold:

- its branch is in `Comfy-Org/ComfyUI_frontend`, not a fork (a deleted fork
  counts as a fork);
- its author and the person who pushed are both allowed by the gate
  (Comfy-Org members);
- neither the author nor the pusher is Dependabot;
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
  A PR closed by a GitHub Actions workflow using `GITHUB_TOKEN` (such as the
  retired-branch closers) sends no close event, so its preview waits for the
  reconcile job.
- **The reconcile job** (every 6 hours) deletes previews of PRs that are
  already closed, in case the close-time teardown was missed.
- **The bucket lifecycle rule** deletes every preview build about 14 days
  after upload, whatever the PR's state. Push again to rebuild an old one.

### Known limits

- **Shared testcloud.** A preview talks to testcloud's real API and data.
  Anything you create there is visible to everyone else using testcloud.
- **Sign in with your own test account.** Never use the shared smoke-test
  credentials in a preview.
- **Signing in.** Two sign-ins apply. Cloudflare Access asks for your Comfy
  Google account first. Then the app itself signs in against testcloud, which
  only admits verified `comfy.org` and `drip.art` accounts, plus any address
  explicitly allowlisted for test and staging. Use your own test account on
  one of those domains.
- **Google and GitHub buttons.** The preview host is not a `comfy.org`
  subdomain, so the app hides the Google and GitHub sign-in buttons. Sign in
  with email and password instead.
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
| URL           | `https://pr-<N>.fe.engcomfy.com`                          | Its own environment URL                                 |
| Start         | Automatic for eligible PRs                                | Add the label                                           |
| Data          | Shared testcloud                                          | Its own                                                 |
| Cost and time | One static build, minutes                                 | Full deploy, much longer                                |
| Removed       | On close or merge, by reconcile, or after 14 days         | When the label is removed or the PR closes              |

Use the label when the change needs its own backend or data, or a backend
change from a cloud PR. The two are independent; a PR can have both.

Maintainers: operations, settings, debugging and security notes live in the
private cloud repo, at docs/runbooks/frontend-static-pr-previews-operations.md.
