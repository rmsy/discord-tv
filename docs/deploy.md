# Deploying

Notes for Isaac. Once CI passes on main, the site deploys by itself from GitHub Actions (D34). Isaac sets that up once (install step 6) and installs the home server himself. No agent deploys anything or runs anything on the server Mac (D28). The files in `ops/` are examples for him to copy and edit.

**Not yet tried on a Mac.** The files were checked where development happens, with `ops/validate.sh`. None of them has run under launchd, so the first install is their first real test. "If it does not start" at the end lists what is most likely to need a change.

## What the app expects you to have set up

These are yours, and there are no steps for them here:

- The DNS record for `tv-home.isaacmoore.me`, DNS only, pointing at the home address.
- A port forwarded on the router to port 443 on the server Mac.
- A Mac that stays awake.

## What goes where

`YOUR_USER` in every example stands for your user name on the server Mac.

| What                              | Where on the server Mac                                   |
| --------------------------------- | --------------------------------------------------------- |
| The code                          | `/Users/YOUR_USER/discord-tv`                             |
| The settings, passcode included   | `/Users/YOUR_USER/.config/discord-tv/env`                 |
| Your Caddyfile                    | `/Users/YOUR_USER/.config/discord-tv/Caddyfile`           |
| The logs                          | `/Users/YOUR_USER/Library/Logs/discord-tv/`               |
| The streams' files, while playing | `/Users/YOUR_USER/Library/Caches/discord-tv/hls`          |
| The four services                 | `/Library/LaunchDaemons/me.isaacmoore.discord-tv.*.plist` |

The settings and the Caddyfile live outside the repo, so an update never touches them and nothing private can be committed.

| Service  | What it does                                                                |
| -------- | --------------------------------------------------------------------------- |
| `server` | Runs `ops/start-server.sh`: clears what a crash left, then the home server. |
| `caddy`  | Runs Caddy with your Caddyfile: HTTPS in front of the home server (D20).    |
| `logs`   | Runs `ops/rotate-logs.sh` once an hour.                                     |
| `update` | Runs `ops/update.sh` every 5 minutes: updates the server ("Updates").       |

All four start when the Mac starts. `server` and `caddy` start again whenever they exit. They run as you, not as root.

## Install

The Mac needs Node 22.12 or later, pnpm, ffmpeg and Caddy. They can be anywhere: step 4 finds them and writes where into the service files.

1. **Get the code and check the tools.** Run the checks inside `~/discord-tv`, as every later step is: asdf and mise take the Node version from that folder's `.tool-versions`.

   ```sh
   git clone https://github.com/rmsy/discord-tv.git ~/discord-tv
   cd ~/discord-tv
   node --version          # v22.12.0 or later
   pnpm --version
   ffmpeg -version | head -n 1
   caddy version
   ```

   If Node is missing or older, install a newer one the way you installed Node, then check again:

   | Node from | Install                                             |
   | --------- | --------------------------------------------------- |
   | Homebrew  | `brew install node`                                 |
   | asdf      | `asdf install nodejs`, which reads `.tool-versions` |
   | mise      | `mise install`, which reads `.tool-versions`        |
   | nvm       | `nvm install 22`                                    |
   | fnm       | `fnm install 22 && fnm use 22`                      |
   | Volta     | `volta install node@22`                             |

   Then install the code's dependencies:

   ```sh
   pnpm install --frozen-lockfile
   ```

2. **Write the settings.** These lines copy the example with your user name in place of `YOUR_USER`. Then fill in `PASSCODE` and `DEVICE_URL`. "Settings" below lists them all.

   ```sh
   mkdir -p ~/.config/discord-tv ~/Library/Logs/discord-tv
   sed "s|YOUR_USER|${USER:?}|g" ops/discord-tv.env.example >~/.config/discord-tv/env
   chmod 600 ~/.config/discord-tv/env
   ```

3. **Write your Caddyfile.** These lines copy the example with your user name in place of `YOUR_USER`. Make the two choices marked in it ("The outside port and the certificate" below), then check it.

   ```sh
   sed "s|YOUR_USER|${USER:?}|g" ops/Caddyfile >~/.config/discord-tv/Caddyfile
   caddy validate --config ~/.config/discord-tv/Caddyfile --adapter caddyfile
   ```

   If it shows an error, fix it before step 4: the service would stop at every start on the same error.

4. **Install the services and start them.** First find the tools:

   ```sh
   cd ~/discord-tv
   node_bin=$(command -v node)
   case $node_bin in */shims/* | */.volta/* | *fnm_multishells*) node_bin=$(node -p process.execPath) ;; esac
   node_dir=$(dirname "$node_bin")
   ffmpeg_dir=$(dirname "$(command -v ffmpeg)")
   git_dir=$(dirname "$(command -v git)")
   caddy_bin=$(command -v caddy)
   printf '%s\n' "$node_dir" "$ffmpeg_dir" "$git_dir" "$caddy_bin"
   ```

   It should print three folders and the full path of `caddy`. If one is `.` or empty, go back to step 1. If Caddy is one you built for the DNS challenge ("The DNS challenge" below), set `caddy_bin` to its full path instead.

   The service runs these very files. Where `node` is a version manager's shim, the `case` line takes the Node binary the shim runs, because a shim picks its version from settings a service does not see the way your shell does. So after you install a different Node, or remove that one, do this step again for `server` and `update`. A path with `shims` in it must not be printed: install ffmpeg, git or Caddy with Homebrew instead.

   Then install the services. Each is stopped first if it is running, so the same lines install a service again: to do one alone, put its name in place of `server caddy logs update`. To install all but the updater, leave `update` out ("Updates" below).

   ```sh
   touch ~/Library/Logs/discord-tv/caddy-start.log ~/Library/Logs/discord-tv/rotate.log
   for service in server caddy logs update; do
     plist=me.isaacmoore.discord-tv.$service.plist
     sed -e "s|YOUR_USER|$USER|g" -e "s|NODE_DIR|${node_dir:?find the tools first}|g" \
       -e "s|FFMPEG_DIR|${ffmpeg_dir:?}|g" -e "s|GIT_DIR|${git_dir:?}|g" -e "s|CADDY_PATH|${caddy_bin:?}|g" \
       "ops/$plist" >"/tmp/$plist" || break
     sudo launchctl bootout "system/me.isaacmoore.discord-tv.$service" 2>/dev/null
     sudo cp "/tmp/$plist" /Library/LaunchDaemons/
     sudo launchctl bootstrap system "/Library/LaunchDaemons/$plist"
   done
   ```

5. **Look.** The last line of the server's log should be a `listening` event, and the updater's log should say what it found.

   ```sh
   tail ~/Library/Logs/discord-tv/server.log
   tail ~/Library/Logs/discord-tv/update.log
   ```

6. **Set up the site's deploys.** The workflow "Deploy the site" (`.github/workflows/deploy.yml`) deploys the site to `tv.isaacmoore.me` by itself ("The site" under "Update" below). Its settings are in `site/wrangler.jsonc`. It needs these from you, once:
   1. **A Cloudflare API token.** On Cloudflare's Account API tokens page, choose Create Token, then "Edit Cloudflare Workers" ([Cloudflare's steps](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)). Limit it to your account and to the `isaacmoore.me` zone. Cloudflare shows the token once, so copy it then.
   2. **The `production` environment on GitHub.** In the repository's Settings, under Environments, make one named `production`. Under "Deployment branches and tags" choose "Selected branches and tags" and add `main`. Leave "Required reviewers" off: a deploy waits for no one (D34). Under "Environment secrets" add two:

      | Secret                  | What it is                                                                                                                            |
      | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
      | `CLOUDFLARE_API_TOKEN`  | The token.                                                                                                                            |
      | `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare account's ID ([where to find it](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)). |
      | `SENTRY_AUTH_TOKEN`     | Sentry's token for uploading the page's source maps (step 3). Optional.                                                               |

      Put them in the environment, not in the repository's secrets: a workflow on any branch can read those, and Claude's branches run workflows here.

   3. **Sentry, for the page's errors.** Optional: without it the page reports nothing, and the site deploys as before.
      1. In the `moore-media` organization on Sentry, create a Browser JavaScript (React) project named `discord-tv-site`. Its Client Keys page shows its DSN. Put the DSN in `site/wrangler.jsonc` as `SENTRY_DSN`, under `env.production.vars` ("Settings" below), and merge that. A DSN is public by design: every page carries it.
      2. In the organization's settings, under Developer Settings, Organization Tokens, create a token and save it in the `production` environment as `SENTRY_AUTH_TOKEN`. Each deploy then uploads the page's source maps, so that Sentry shows readable stack traces, and leaves them out of the files the site serves. With Sentry's GitHub integration installed and `rmsy/discord-tv` added to it (Settings, Integrations, GitHub), each deploy also links its release to the commits it brings. Without the token nothing is uploaded. A step that fails warns, and the deploy goes on.
      3. In the organization's settings, under Security & Privacy: keep data scrubbing on, add `passcode` to Additional Sensitive Fields, and turn on "Prevent storing IP addresses". The page already leaves out the passcode and every friend's IP address; these keep them out if it ever slips.

   4. **Google Analytics, for how friends use the site.** Optional: without it the page loads nothing from Google and counts nothing, and the site deploys as before. It uses Google Analytics for Firebase on the free Spark plan, and no other Firebase product (issue 429).
      1. In the [Firebase console](https://console.firebase.google.com/), create a project on the Spark plan with Google Analytics turned on, and add a web app to it. Its config shows `apiKey`, `authDomain`, `projectId`, `appId` and `measurementId`. Put them in `site/wrangler.jsonc` under `env.production.vars`, as `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` and `FIREBASE_MEASUREMENT_ID` ("Settings" below), and merge that. A Firebase web config is public by design: every page carries it. With any of the five empty, the page starts no Analytics.
      2. In Google Analytics, Admin, for that property:
         - Data collection: leave Google signals off.
         - Data retention: event and user data 2 months.
         - Product links: link no Google Ads account.
         - Data streams, the web stream, Redact data: turn on email redaction and query parameter redaction, with the parameter `passcode`. The page already sends neither the passcode nor any query; this keeps them out if it ever slips.
         - Data streams, the web stream, Enhanced measurement: keep Page views, and in its advanced settings turn off "Page changes based on browser history events". Turn off the rest: scrolls, outbound clicks, site search, form interactions, video engagement and file downloads. The page has no links, search, forms, downloads or YouTube players (video engagement is only for those), and a page view sent on a change of address would read the address itself, not the bare one the page hands Analytics ([Enhanced measurement events](https://support.google.com/analytics/answer/9216061)).
      3. To see events arrive, open the site in Chrome with Google's Google Analytics Debugger extension on, and watch Admin, DebugView ([Monitor events in DebugView](https://support.google.com/analytics/answer/7201382)). A browser that blocks Google's analytics is not counted, and plays as before.

   A deploy that finds a secret missing fails and names it. Add it, then open the failed run in the Actions tab and choose "Re-run all jobs". If a deploy ran before you made `production`, GitHub made it, with neither limit nor secrets: set it up as above.

7. **Sentry, for the home server's errors.** Optional: without it the server reports nothing, and runs as before.
   1. In the `moore-media` organization on Sentry, the Node.js project `discord-tv-server` has the server's reports. Its Client Keys page shows its DSN.
   2. Add it to the settings as `SENTRY_DSN=<the DSN>` ("Settings" below), then restart the server:

      ```sh
      sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.server
      ```

      A DSN that is not right stops the server, and `server.log` says so.

   3. The organization's settings from step 6.3 cover this project too.

With FileVault on, "when the Mac starts" means once someone has unlocked the disk at the login screen.

## Settings

Every setting of the home server is a line in the one environment file, `~/.config/discord-tv/env`. `ops/discord-tv.env.example` has them all with no real values. The server reads them in `server/config.ts`, and when one is missing or wrong it says which in the log and stops.

Write `NAME=value`, one to a line. Put a value in single quotes if it has a `#` or a space in it.

| Setting             | Needed | Left out, it is                        | What it is                                                                                                                   |
| ------------------- | ------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `PASSCODE`          | yes    |                                        | What friends' links carry.                                                                                                   |
| `DEVICE_URL`        | yes    |                                        | The HDHomeRun's address on the home network, as `http://<its address>`. Use the address, not a `.local` name.                |
| `HLS_DIR`           | yes    |                                        | The folder for the streams' files. `ops/start-server.sh` empties it at every start, and insists it is named `hls`.           |
| `SITE_ORIGIN`       |        | `https://tv.isaacmoore.me`             | Where the site is served. The only origin the server answers.                                                                |
| `HOST`              |        | `127.0.0.1`                            | The address the server listens on. Leave it: Caddy must reach the server from the same Mac ("The passcode and Caddy's log"). |
| `PORT`              |        | `8080`                                 | The port the server listens on. The `reverse_proxy` line of the Caddyfile names it too.                                      |
| `ENCODER`           |        | `videotoolbox` on a Mac                | What ffmpeg encodes the picture with: `videotoolbox` or `x264`.                                                              |
| `FFMPEG_PATH`       |        | `ffmpeg` on the service's `PATH`       | The ffmpeg to run.                                                                                                           |
| `DEVICE_STREAM_URL` |        | port 5004 of `DEVICE_URL`              | Where the device's streams are.                                                                                              |
| `GUIDE_URL`         |        | `https://api.hdhomerun.com/api/xmltv`  | Where the guide is downloaded from.                                                                                          |
| `GUIDE_CACHE_DIR`   |        | `.cache/discord-tv/guide` in your home | The folder the guide is kept in.                                                                                             |
| `IDLE_TIMEOUT_MS`   |        | `7200000` (2 hours)                    | How long nobody touches the page before "Still watching?", in milliseconds.                                                  |
| `IDLE_GRACE_MS`     |        | `60000` (60 seconds)                   | How long "Still watching?" waits for an answer, in milliseconds.                                                             |
| `SENTRY_DSN`        |        | nothing reported                       | Where the server reports its errors, traces and warnings: the `discord-tv-server` project's DSN in Sentry (install step 7).  |

The site's settings are not secret and live in the repo, in `site/wrangler.jsonc` under `env.production.vars`:

| Setting           | What it is                                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONTACT_NAME`    | Who the offline screen says to ask.                                                                                                                                                                       |
| `HOME_SERVER_URL` | The home server's address as friends' browsers reach it: `https://tv-home.isaacmoore.me`.                                                                                                                 |
| `SENTRY_DSN`      | The `discord-tv-site` project's DSN in Sentry (install step 6), already filled in. Left empty, the page reports no errors anywhere.                                                                       |
| `FIREBASE_*`      | The five values of the Firebase web app's config (install step 6.4), already filled in for the `discord-tv-f39bb` project. With any of them empty, the page counts nothing and loads nothing from Google. |

## The outside port and the certificate

Both are yours to choose, and both are marked in `ops/Caddyfile`.

**The outside port.** The router forwards one outside TCP port to port 443 on the server Mac. With outside port 443 there is nothing more to do. With any other, friends' browsers need the port in the address: add it to `HOME_SERVER_URL` in `site/wrangler.jsonc`, as in `https://tv-home.isaacmoore.me:8443`. The site deploys again once that change is on main and CI passes.

**The certificate challenge** is how Caddy proves to the certificate authority that the name is yours. Which ones can work depends on the outside port ([Caddy's notes on automatic HTTPS](https://caddyserver.com/docs/automatic-https)):

| Challenge | Works when                                                | What to do                 |
| --------- | --------------------------------------------------------- | -------------------------- |
| TLS-ALPN  | The outside port is 443.                                  | Nothing.                   |
| HTTP      | Outside port 80 is also forwarded, to port 80 on the Mac. | Nothing.                   |
| DNS       | Always, whatever the outside port.                        | "The DNS challenge" below. |

### The DNS challenge

1. Use a Caddy built with your DNS provider's module. Homebrew's Caddy has none. [Caddy's download page](https://caddyserver.com/download) builds one with the module you pick.
2. Uncomment the `tls` block in your Caddyfile. It is written for Cloudflare.
3. Put the provider's token in the environment file, as `CLOUDFLARE_API_TOKEN`.
4. Have Caddy read that file. In the installed `/Library/LaunchDaemons/me.isaacmoore.discord-tv.caddy.plist`, add these two lines after `<string>run</string>`, with your user name in place of `YOUR_USER`. Then load the file again ("Change a service file" below).

   ```xml
   <string>--envfile</string>
   <string>/Users/YOUR_USER/.config/discord-tv/env</string>
   ```

## The passcode and Caddy's log

The example Caddyfile keeps no access log, and cuts the `passcode` parameter out of every address in the log Caddy keeps about itself. Keep both that way.

The reason is how the passcode travels (`shared/README.md`). A browser cannot add a header to some requests, so on those the passcode is in the address, as `?passcode=…`:

- the event stream, `/events`;
- every playlist and segment, `/hls/…`;
- a leave sent as the page closes.

An access log writes down the address of every request, so it would hold the passcode thousands of times an evening. Caddy also writes the address of a request that fails, such as one that arrives while the home server is restarting, into its own log. The filter is for those.

The home server logs only the path of a request, never the query.

### Wrong passcodes

The home server slows repeated wrong tries from one address. Behind Caddy every request arrives from the Mac itself, so the server takes the asker's address from the `X-Forwarded-For` header that Caddy writes, and believes that header only on a connection from the Mac itself. Two things keep this working:

- `HOST` stays `127.0.0.1`, with Caddy on the same Mac. Reached from anywhere else, the server counts every friend as one address, and a run of wrong tries by anyone locks all of them out.
- The Caddyfile has no `header_up` line that removes or changes `X-Forwarded-For`. Without the header, no wrong try is ever slowed.

### Addresses

Nothing about a viewer is stored (A5). The home server keeps an address in memory only, from a wrong try until fifteen minutes have passed without another, and never writes it down.

Caddy's own log does hold the address of a request that failed. The example keeps `caddy.log` to five files of 10 MiB and at most 30 days (`roll_keep_for 720h`). Lower that if you want them gone sooner.

## After the install

Restarting, stopping and starting the services, reading the logs and changing the passcode are in `docs/runbook.md`. This section is about changing what is installed.

Every `launchctl` line needs `sudo`. The services are named `system/me.isaacmoore.discord-tv.server`, `…caddy`, `…logs` and `…update`.

### Updates

The `update` service keeps the home server on the newest commit of main whose CI passed (D34). Every 5 minutes `ops/update.sh`:

1. asks GitHub which commit that is, without signing in. GitHub allows 60 such asks an hour, and it makes 12;
2. asks the home server how many are watching, the way a page does, which counts as no viewer and starts no channel. If anyone is watching, or the server does not answer, it waits for the next run;
3. moves `~/discord-tv` to that commit and runs `pnpm install --frozen-lockfile`, with the pnpm that `package.json` names;
4. asks again. If someone started watching meanwhile, it moves the checkout back and tries at a later run;
5. stops the home server, which launchd starts again on the new code, and waits up to a minute for `listening` in `server.log`. If it does not come, it goes back to the commit before, installs and restarts again. It does the same when the install fails. A commit that fails is tried again at later runs, 3 times in all, because a device that does not answer for a minute stops a good commit too.

It changes nothing, and says why in `update.log`, when:

- a file you copy by hand changed: a service file or `Caddyfile` or `discord-tv.env.example` in `ops/`, or the Node version in `.tool-versions`. Update by hand, below;
- the checkout is ahead of that commit, as when you moved it yourself, or is not on main;
- the checkout has changes of its own (`git status` lists them);
- that commit already failed 3 times.

To update without waiting for nobody to be watching, update by hand. Everyone watching loses the picture for up to about 30 seconds. To turn the updater off until you turn it on again, and back on:

```sh
sudo launchctl bootout system/me.isaacmoore.discord-tv.update
sudo launchctl bootstrap system /Library/LaunchDaemons/me.isaacmoore.discord-tv.update.plist
```

### Update by hand

```sh
cd ~/discord-tv
before=$(git rev-parse HEAD)
git pull
pnpm install --frozen-lockfile
git diff "$before" HEAD -- ops/ .tool-versions
sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.server
```

The `git diff` line shows whether an example in `ops/`, or the Node version, changed. If one did, carry the change into your own copy:

- `discord-tv.env.example` or `Caddyfile`: edit your copy in `~/.config/discord-tv/`, then restart that service (`docs/runbook.md`).
- A service file: install it again with install step 4, both blocks, with only that service's name in the loop. This replaces the installed copy, so repeat any change you made to it ("Change a service file" below).
- The Node version in `.tool-versions`: install it as in install step 1, then do step 4 again for `server` and `update`.

Once the checkout is on that commit, the updater carries on by itself from there.

#### The site

Every push to main whose CI run passes deploys the commit it ran on, unless a newer commit on main has passed CI by the time the deploy starts: then that newer commit's own run deploys it, and the older run says so in a notice. A commit that passed still deploys while a newer one's CI is running, or if that fails. A failed or cancelled CI run deploys nothing. Deploys run one at a time, in the order their CI runs finished.

- **To see a deploy**, open the "Deploy the site" runs in the repository's Actions tab, or the Worker's Deployments page on Cloudflare (Workers & Pages, `discord-tv`, Deployments). `https://tv.isaacmoore.me/config` shows the deployed settings.
- **To roll back**, on that Deployments page choose the menu beside an earlier version, then Rollback. Every passing merge makes a version, so the one just before may be the same site ([Cloudflare's notes](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)). Or, from a Mac where wrangler is signed in to Cloudflare, run `pnpm --filter @discord-tv/site exec wrangler rollback --name discord-tv` inside `~/discord-tv`. It goes back to the version before the current one. To pick another, put its ID after `rollback`: `wrangler versions list --name discord-tv`, run the same way, lists each version's ID with a message naming its commit. The next passing merge deploys over a rollback, so revert the change on main too.
- **To deploy a commit again**, re-run its "Deploy the site" run. That deploys only a commit no newer one has passed CI since; to go back further, roll back.

### Change a service file

Edit the installed copy in `/Library/LaunchDaemons/`, not the example in `ops/`, then load it again:

```sh
service=caddy
sudo launchctl bootout system/me.isaacmoore.discord-tv.$service
sudo launchctl bootstrap system /Library/LaunchDaemons/me.isaacmoore.discord-tv.$service.plist
```

### Remove

```sh
for service in server caddy logs update; do
  sudo launchctl bootout system/me.isaacmoore.discord-tv.$service
  sudo rm /Library/LaunchDaemons/me.isaacmoore.discord-tv.$service.plist
done
```

## If it does not start

- **`server.log` says `node: command not found`**, or a version manager's "No version is set for command node". The service cannot find Node on its `PATH`: the installed file names a version manager's shims, a Node that has since been removed, or only `/opt/homebrew/bin`. See what it holds:

  ```sh
  plutil -extract EnvironmentVariables.PATH raw /Library/LaunchDaemons/me.isaacmoore.discord-tv.server.plist
  ```

  Check Node as in install step 1, then do install step 4 again for `server` alone.

- **`server.log` says `YOUR_USER`.** Your environment file still has `YOUR_USER` in place of your user name. Fill it in and restart the server:

  ```sh
  sed -i '' "s|YOUR_USER|${USER:?}|g" ~/.config/discord-tv/env
  sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.server
  ```

- **`server.log` says it could not make `HLS_DIR`.** Set `HLS_DIR` in the environment file to a folder under your home, named `hls`, and restart the server.
- **`server.log` is empty or missing.** The service could not run the script. `launchctl print` ("Start, stop and restart" in `docs/runbook.md`) shows its last exit code. Check the paths in the installed service file.
- **`server.log` names a setting.** Fix it in the environment file and restart the server (`docs/runbook.md`).
- **`server.log` says the device cannot be reached.** The server stops when the device does not answer, and launchd starts it again every 10 seconds. If `curl <DEVICE_URL>/discover.json` in Terminal answers while the service still cannot reach it, macOS may be keeping the service off the home network. Apple says a service that launchd starts is let through by itself ([TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy), "macOS considerations"), but one that runs as a user, as these do, has been [reported](https://developer.apple.com/forums/thread/772178) not to be. The same note gives the way out, on macOS 15.5 or later: tell macOS the HDHomeRun's address is always allowed, then restart the Mac. Put the device's address in place of `DEVICE_ADDRESS`. The first line is for a Mac on Ethernet and the second for one on Wi-Fi, and each replaces any list already set.

  ```sh
  sudo defaults write com.apple.network.local-network AllowedEthernetLocalNetworkAddresses -array "DEVICE_ADDRESS/32"
  sudo defaults write com.apple.network.local-network AllowedWiFiLocalNetworkAddresses -array "DEVICE_ADDRESS/32"
  ```

- **Channels fail to start with `videotoolbox`.** The hardware encoder has not been tried from a service that starts at boot. Set `ENCODER=x264` to find out whether that is the cause.
- **There is no `caddy.log`, and `caddy-start.log` says `permission denied` for a folder under `/Users/YOUR_USER`.** Your Caddyfile still has `YOUR_USER` in place of your user name, so Caddy cannot open its log and stops. Fill it in, check it, and restart Caddy:

  ```sh
  sed -i '' "s|YOUR_USER|${USER:?}|g" ~/.config/discord-tv/Caddyfile
  caddy validate --config ~/.config/discord-tv/Caddyfile --adapter caddyfile
  sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.caddy
  ```

- **`update.log` says it could not tell who is watching**, every 5 minutes. The updater reads the passcode, `HOST` and `PORT` from the environment file and asks the home server on this Mac. It names what failed: a home server that is not running (see `server.log`), or a passcode it refused, which means the server is still running with an old one: restart it.
- **`update.log` says it could not ask GitHub, or could not fetch.** The Mac cannot reach GitHub just then. It tries again in 5 minutes.
- **`update.log` says `node: not found` or `git: not found`.** Check the installed file's `PATH`, as for `node` in the first item of this list, then do install step 4 again for `update`.
- **`update.log` is empty or missing.** launchd could not run the script. `sudo launchctl print system/me.isaacmoore.discord-tv.update` shows its last exit code. Check the paths in the installed service file.
- **`caddy-start.log` shows any other error.** Caddy could not read your Caddyfile. `caddy validate` says where.
- **`caddy.log` shows the certificate failing.** The challenge cannot get through: see "The outside port and the certificate".

## Checking these files

`ops/validate.sh` checks the Caddyfile with a real Caddy, the service files, the three scripts, the updater against a scratch repository and stand-ins for GitHub and the home server, that install steps 2 to 4 fill every placeholder in the examples, and that every setting is listed here and in the example. Run it on the dev Mac or in the cloud, never on the server Mac. It needs Caddy on the `PATH`, or named with `CADDY=`.
