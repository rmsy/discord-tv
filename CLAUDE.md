# Discord TV

A website where a few friends watch over-the-air TV from Isaac's HDHomeRun at home. A home server on a Mac pulls each tuned channel from the device, transcodes it once with ffmpeg, and serves it as HLS straight from home to everyone on that channel. The site is a React app on Cloudflare Workers. Both live in one pnpm workspace with a shared types package.

- `docs/requirements.md`: what v1 does. Its "Decisions since" section overrides anything above it.
- `docs/architecture.md`: how the code is laid out and why. Read it before your first ticket.
- `docs/findings/`: what the checks on the real device and network found. Tickets blocked by a check build on its findings.
- `design/`: the picked screens from the Whisper design. Reference only; never import from it. To view a screen, run `python3 -m http.server` inside `design/` and open a `.dc.html` file. Where a screen and a decision differ, the decision wins (see `design/README.md`).

## Development only

This project only develops the application. Once CI passes on main, the site deploys itself from GitHub Actions and an updater Isaac installs on the server Mac moves the home server to that commit when nobody is watching (D34). Setting those up and running them is Isaac's. Never run anything on the server Mac, never deploy, start or re-run a deploy, and never set up or test the router, the port forward, DNS, Caddy on the server, or keeping the Mac awake. Development and checks on real hardware happen on Isaac's dev Mac or in the cloud. Writing deployment notes and example files for Isaac (`docs/deploy.md`, `docs/runbook.md`, `ops/`), and the deploy workflow and the updater when a ticket owns them, is fine; running them is not.

## Personal setup only

On Isaac's Mac this project uses only his personal Claude setup, `~/.claude-personal`. If a session finds it has loaded settings from `~/.claude`, a work email, or work plugins or connectors, it stops at once, acts on nothing, and tells Isaac. Commits are authored as `rmsy@me.com`.

## Way of working

Work is tracked as GitHub issues on the [Discord TV board](https://github.com/users/rmsy/projects/11). Each session works one issue, as "ticket 12". Any issue whose blockers are all closed can be worked.

**The ticket is the plan.** Each issue lists the requirements it covers, its acceptance criteria, the files it owns and what it must not touch. Implement straight from it. Stop and ask only if the ticket is ambiguous, contradicts the requirements, or you believe it is wrong.

For every ticket, in order:

1. **Read it**: `gh issue view <n>`. If any issue under "Blocked by" is still open, stop and say which.
2. **Set up**: `pnpm install --frozen-lockfile`, then `pnpm issue:start <n>` to mark the issue In Progress on the board. Before ticket 5 has merged there is no `package.json`: skip the install and run `scripts/issue-start.sh <n>` directly. Then check that no work in flight edits the same files (see "Chain tickets that share files" below).
3. **Implement** only inside the ticket's "Owns" paths. Tests ship with the change, and so do the docs that describe it, wherever they live (see "Stay inside Owns" below).
4. **Verify**: `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm test:e2e` when the ticket says so. For anything visible, also look at it in `pnpm dev` and compare it with its screen in `design/`.
5. **Simplify**: run `/simplify` on the diff, then verify again. Skip it for a tiny change (see "How much review" below).
6. **Review**: run `/code-review` on the diff at the level "How much review" below gives. Sort each finding into one of three:
   - a real defect in your change: fix it, then verify again;
   - a real defect you cannot fix here (in code outside your "Owns" paths, or too large): it becomes a follow-up issue in step 8;
   - uncertain, or you believe it is wrong: do not act on it and do not file it. List it in the pull request description with one line on why, for Isaac to rule on.

   Skip this step only where "How much review" allows it, not because the change looks small.
7. **Commit and rebase**: commit, `git fetch --prune origin`, `git rebase origin/main`, then verify again. If a conflict's resolution is not obvious, `git rebase --abort` and stop.
8. **File follow-ups**: anything you found and did not fix gets its own issue (`gh issue list --search` first, then `gh issue create`). A `TODO` comment or a line in the summary is not enough.
9. **Open the pull request**: push the branch and `gh pr create` with `Fixes #<n>` in the description. The description says what `/code-review` found and what you did about each finding: fixed, filed as an issue (with its number), or left for Isaac to rule on. If the review was skipped as a tiny change, it says so.
10. **Get CI green**: `gh pr checks --watch`. If a check fails, read its log, fix the cause, verify locally, push, and watch again. Repeat until every check passes. Never weaken or skip a test to get there. If a failure is not caused by your change, or you cannot fix it inside your "Owns" paths, stop and say so: that pull request is not ready for review.
11. **Answer comments**: if a review comment arrives, fix what it asks or reply saying why not, then verify, push, and get CI green again.
12. **Notify Isaac**: only once every check has passed, send one notification with the PushNotification tool, for example "Ticket 12: PR #57 is green and ready for review". Then stop. Isaac reviews and merges. If you stopped early at any step, notify him of that instead, leading with what is blocking.

In your final message, list the pull request, what the code review found (or that it was skipped as a tiny change), the follow-up issues you filed (or say there were none), and anything Isaac needs to do by hand.

### How much review

Use the level of the riskiest thing the change touches. A change in a risky area is never tiny.

- **Risky areas** (the passcode, tuners, ffmpeg, the shared contract): `/simplify`, then `/code-review high`.
- **Normal tickets**: `/simplify`, then `/code-review medium`.
- **Substantive doc changes**: at least `/code-review medium`.
- **Tiny changes** (comments, docs or other changes with no logic, under about 20 lines): skip `/simplify`, and run `/code-review low` or skip the review. A doc change is tiny only when it is a minimal edit; one that adds or changes a rule, a step or a behaviour is substantive.

### Check tickets

Tickets labelled `check` (1 to 3) answer questions on the real device, from Isaac's dev Mac. Their acceptance criteria are questions. They end by writing `docs/findings/<name>.md` with each answer and the list of later tickets the findings change. They need the home network, so they cannot run from a cloud session. A step marked "Isaac's step" is his to do: stop and ask him for it.

### End to end tests

- Code under `e2e/` starts the home server and the fake device as separate processes and never imports server code. `e2e/` is typechecked with the DOM types, which clash with the Node stream and fetch types that server code uses.
- The built site reads one home server address, `http://localhost:8080`, from `/config` (`HOME_SERVER_URL` at the top level of `site/wrangler.jsonc`), so the harness starts the home server on port 8080 and Playwright runs one worker.

### In a cloud session

A session running in the cloud reaches GitHub only through `gh api repos/rmsy/discord-tv/...`. `gh issue`, `gh pr` and `gh project` do not work there.

- Read the issue and open the pull request with the REST equivalents.
- Skip `pnpm issue:start`: the board cannot be reached. Say so in the pull request description.
- Follow the pull request's checks and comments through the session's own pull request subscription instead of `gh pr checks --watch`.
- If PushNotification is not available, the notification is the reply in the session's thread.
- Run the end to end tests as `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium pnpm test:e2e --project=chromium`. WebKit is not installed, so CI checks it.
- A failure that happens only in WebKit cannot be reproduced here. CI uploads the failing test's trace as the `playwright-traces-webkit-<n>` artifact, where n is the share of the specs that machine ran. If that is not enough to fix it, stop and tell Isaac.
- That variable, which `playwright.config.ts` reads, points the Chromium project at the Chromium already in the container (look under `$PLAYWRIGHT_BROWSERS_PATH` if that path has moved). The Playwright this repo installs expects a newer build than the container ships.

### Rules that keep parallel agents apart

Several agents work at the same time, each in its own worktree.

- **Stay inside "Owns".** If the ticket cannot be done without editing a file outside it, stop and say so.
  - **Except docs that describe your change.** A Markdown doc, README or line of this file that your change makes out of date, or that should mention what your change adds, is updated in the same pull request, wherever it lives, without asking. That includes `shared/README.md`, as long as it still matches the frozen contract. It does not include code or its comments, `design/`, `docs/requirements.md` or `docs/findings/`: those two record what Isaac decided and what the checks found. Do not file a follow-up for such a doc.
- **Chain tickets that share files.** Compare your ticket's "Owns" with the "Owns" of every issue In Progress on the board and the changed files of every open pull request (a cloud session, which cannot read the board, sees only the pull requests). If your ticket has no pull request yet and overlaps an open pull request or a lower-numbered issue In Progress, mark your issue blocked by it (`gh api -X POST repos/rmsy/discord-tv/issues/<yours>/dependencies/blocked_by -F issue_id=<id>`, where `<id>` is `gh api repos/rmsy/discord-tv/issues/<its number> --jq .id`) and stop, saying which. A follow-up whose "Owns" overlaps work in flight, your own included, is filed blocked by that issue in the same way, and you carry on. A line added to a shared list, such as `SPEC_SECONDS` in `playwright.config.ts`, or to a doc is not an overlap. Tickets that share no files all still run in parallel.
- **`shared/` is frozen** once ticket 6 has merged. If the contract is missing something, stop and raise it. Do not patch it locally or work around it with a cast.
- **Site and home server across versions.** They update separately, so a change to what they send each other must work with the previous version of the other side, and any older one still running: add fields as optional, add no new values to what the other side already reads, and keep old fields until both sides have moved ("Across versions" in `docs/architecture.md`). Any change to `shared/` already needs Isaac's ruling.
- **Do not edit any `package.json`, the lockfile or CI.** Ticket 5 installs everything. If a dependency is missing, stop and say so.
- **`server/core/` stays pure**: no I/O, no `Date.now()`, no environment. The clock is passed in.
- **`PlayerScreen` and the screen components stay pure**: props and actions in, no fetching, no storage. Live data arrives only through `site/src/pages/`, except channel logos, which reach the screens through the `Logos` context the pages provide ("Channel logos" under "The site" in `docs/architecture.md`).
- Stubs left by wave 0 throw "not implemented" and name the ticket that replaces them. Replace your own; leave the others.
- **Nothing private goes in the repo**: no passcode, no `DeviceAuth`, no home IP address, no broadcast recording.

### UI copy

Say only what will happen or what the viewer can do, in as few words as possible. Never explain how the system works or why, and never mention tuners.

### Commits

Subject in the imperative, no prefix, saying what changed. Body in plain prose saying why, wrapped at about 72 columns. Reference the issue with `Refs #<n>` (the pull request carries `Fixes #<n>`).

### Hooks

`.claude/settings.json` formats and lints each file you edit, and runs typecheck and tests when you stop. They act on the worktree you are editing, not the main checkout, and do nothing until ticket 5 has merged. If a hook reports a failure, fix it; do not work around it.

## Remote and mutating actions

Never run anything that changes state outside your worktree, except what is listed under "Allowed". That includes:

- pushing to `main`, plain `--force` pushing, or merging a pull request
- `pnpm deploy` in any form (`--help` included, which runs the deploy script) or `wrangler deploy`
- starting, re-running or cancelling the deploy workflow, or changing the `production` environment, its secrets or the repository's rulesets
- `wrangler secret put`, or creating, changing or deleting any Cloudflare resource or DNS record
- running anything on the server Mac
- changing anything on the router or the HDHomeRun
- any write to the project board other than `pnpm issue:start`
- closing, relabelling or editing issues other than creating follow-ups

Allowed:

- Pushing your feature branch and opening or updating its pull request. After a rebase of an already-pushed branch, `git push --force-with-lease origin <branch>` (never plain `--force`).
- `gh issue create` for follow-ups.
- Marking your issue, or a follow-up you filed, blocked by another (see "Chain tickets that share files").
- `pnpm issue:start <n>` for the issue you are working on.
- In a check ticket, reading from the HDHomeRun and tuning its channels.

When one of the forbidden actions is needed, stop and give Isaac the exact command or step. Deploying, starting a deploy and anything on the server Mac are never needed by a ticket: they are Isaac's alone. A merge to main deploys once CI passes, which is one more reason merging is his.
