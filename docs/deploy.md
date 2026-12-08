# Deploying

Notes for Isaac. He deploys by hand, and nothing in this project deploys anything or runs anything on the server Mac (D24, D28). The files in `ops/` are examples for him to copy and edit.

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
| The three services                | `/Library/LaunchDaemons/me.isaacmoore.discord-tv.*.plist` |

The settings and the Caddyfile live outside the repo, so an update never touches them and nothing private can be committed.

| Service  | What it does                                                                |
| -------- | --------------------------------------------------------------------------- |
| `server` | Runs `ops/start-server.sh`: clears what a crash left, then the home server. |
| `caddy`  | Runs Caddy with your Caddyfile: HTTPS in front of the home server (D20).    |
| `logs`   | Runs `ops/rotate-logs.sh` once an hour.                                     |

All three start when the Mac starts. `server` and `caddy` start again whenever they exit. They run as you, not as root.

## Install

The Mac needs Node 22.12 or later, pnpm, ffmpeg and Caddy. The service files expect them in `/opt/homebrew/bin`. If yours are elsewhere, change the `PATH` in the installed `server` file and the path to `caddy` in the installed `caddy` file after step 4 ("Change a service file" below).

1. **Get the code.**

   ```sh
   git clone https://github.com/rmsy/discord-tv.git ~/discord-tv
   cd ~/discord-tv
   pnpm install --frozen-lockfile
   ```

2. **Write the settings.** Fill in `PASSCODE` and `DEVICE_URL`, and replace `YOUR_USER`. "Settings" below lists them all.

   ```sh
   mkdir -p ~/.config/discord-tv ~/Library/Logs/discord-tv
   cp ops/discord-tv.env.example ~/.config/discord-tv/env
   chmod 600 ~/.config/discord-tv/env
   ```

3. **Write your Caddyfile.** Replace `YOUR_USER` and make the two choices marked in it ("The outside port and the certificate" below). Then check it.

   ```sh
   cp ops/Caddyfile ~/.config/discord-tv/Caddyfile
   caddy validate --config ~/.config/discord-tv/Caddyfile --adapter caddyfile
   ```

4. **Install the services and start them.**

   ```sh
   cd ~/discord-tv
   touch ~/Library/Logs/discord-tv/caddy-start.log ~/Library/Logs/discord-tv/rotate.log
   for service in server caddy logs; do
     plist=me.isaacmoore.discord-tv.$service.plist
     sed "s/YOUR_USER/$USER/g" ops/$plist | sudo tee /Library/LaunchDaemons/$plist >/dev/null
     sudo launchctl bootstrap system /Library/LaunchDaemons/$plist
   done
   ```

5. **Look.** The last line of the server's log should be a `listening` event.

   ```sh
   tail ~/Library/Logs/discord-tv/server.log
   ```

6. **Deploy the site**, from any Mac where wrangler is signed in to Cloudflare. Its two settings are in `site/wrangler.jsonc`.

   ```sh
   pnpm install --frozen-lockfile
   pnpm deploy
   ```

With FileVault on, "when the Mac starts" means once someone has unlocked the disk at the login screen.

## Settings

Every setting of the home server is a line in the one environment file, `~/.config/discord-tv/env`. `ops/discord-tv.env.example` has them all with no real values. The server reads them in `server/config.ts`, and when one is missing or wrong it says which in the log and stops.

Write `NAME=value`, one to a line. Put a value in single quotes if it has a `#` or a space in it.

| Setting             | Needed | Left out, it is                        | What it is                                                                                                                   |
| ------------------- | ------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `PASSCODE`          | yes    |                                        | What friends' links carry.                                                                                                   |
| `DEVICE_URL`        | yes    |                                        | The HDHomeRun's address on the home network, as `http://<its address>`. Use the address, not a `.local` name.                |
| `HLS_DIR`           | yes    |                                        | The folder for the streams' files. `ops/start-server.sh` deletes it at every start, and insists it is named `hls`.           |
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

The site has two settings. They are not secret and live in the repo, in `site/wrangler.jsonc` under `env.production.vars`:

| Setting           | What it is                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `CONTACT_NAME`    | Who the offline screen says to ask.                                                       |
| `HOME_SERVER_URL` | The home server's address as friends' browsers reach it: `https://tv-home.isaacmoore.me`. |

## The outside port and the certificate

Both are yours to choose, and both are marked in `ops/Caddyfile`.

**The outside port.** The router forwards one outside TCP port to port 443 on the server Mac. With outside port 443 there is nothing more to do. With any other, friends' browsers need the port in the address: add it to `HOME_SERVER_URL` in `site/wrangler.jsonc`, as in `https://tv-home.isaacmoore.me:8443`, and deploy the site again.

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

## Day to day

Every `launchctl` line needs `sudo`. The services are named `system/me.isaacmoore.discord-tv.server`, `…caddy` and `…logs`.

### Restart

```sh
sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.server
```

Everyone watching sees the picture stop for a few seconds. The same line with `caddy` restarts Caddy. Run `caddy validate` on your Caddyfile first.

### Stop and start

```sh
sudo launchctl bootout system/me.isaacmoore.discord-tv.server
sudo launchctl bootstrap system /Library/LaunchDaemons/me.isaacmoore.discord-tv.server.plist
```

A service that is stopped this way stays stopped until the second line or the next start of the Mac.

### Read the logs

| File              | What is in it                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `server.log`      | The home server: one line of JSON for each event. No passcode, and nothing about who asked. |
| `caddy.log`       | Caddy: certificates, and requests that failed.                                              |
| `caddy-start.log` | What Caddy says before it has read your Caddyfile, such as why it could not.                |
| `rotate.log`      | A line for each time a log could not be rotated. Empty when all is well.                    |

```sh
tail -f ~/Library/Logs/discord-tv/server.log
```

A log over 10 MiB is set aside and compressed, and five old ones are kept: `server.log.1.gz` is the newest. Caddy does the same for `caddy.log` by itself. Read an old one with `gzip -dc`.

To see whether a service is running, and how it last ended:

```sh
sudo launchctl print system/me.isaacmoore.discord-tv.server | grep -E "state|last exit"
```

### Change the passcode

1. Change `PASSCODE` in `~/.config/discord-tv/env`.
2. Restart the server, as above.
3. Send friends the new link: `https://tv.isaacmoore.me/#passcode=<the new passcode>`.

Every old link shows "Sorry, Discord TV is private." from then on. A passcode of letters, digits and hyphens needs no special care in the link or in the file.

### Update

```sh
cd ~/discord-tv
before=$(git rev-parse HEAD)
git pull
pnpm install --frozen-lockfile
git diff "$before" HEAD -- ops/
sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.server
```

The `git diff` line shows whether an example in `ops/` changed. If it did, carry the change into your own copy:

- `discord-tv.env.example` or `Caddyfile`: edit your copy in `~/.config/discord-tv/`, then restart that service.
- A service file: install it again. This replaces the installed copy, so repeat any change you made to it ("Change a service file" below).

  ```sh
  service=server
  plist=me.isaacmoore.discord-tv.$service.plist
  sudo launchctl bootout system/me.isaacmoore.discord-tv.$service
  sed "s/YOUR_USER/$USER/g" ops/$plist | sudo tee /Library/LaunchDaemons/$plist >/dev/null
  sudo launchctl bootstrap system /Library/LaunchDaemons/$plist
  ```

If the site changed, deploy it again with `pnpm deploy`.

### Change a service file

Edit the installed copy in `/Library/LaunchDaemons/`, not the example in `ops/`, then load it again:

```sh
service=caddy
sudo launchctl bootout system/me.isaacmoore.discord-tv.$service
sudo launchctl bootstrap system /Library/LaunchDaemons/me.isaacmoore.discord-tv.$service.plist
```

### Remove

```sh
for service in server caddy logs; do
  sudo launchctl bootout system/me.isaacmoore.discord-tv.$service
  sudo rm /Library/LaunchDaemons/me.isaacmoore.discord-tv.$service.plist
done
```

## If it does not start

- **`server.log` is empty or missing.** The service could not run the script. `launchctl print`, above, shows its last exit code. Check the paths in the installed service file.
- **`server.log` names a setting.** Fix it in the environment file and restart.
- **`server.log` says the device cannot be reached.** The server stops when the device does not answer, and launchd starts it again every 10 seconds. If `curl <DEVICE_URL>/discover.json` in Terminal answers while the service still cannot reach it, macOS may be keeping the service off the home network. Apple says a service that launchd starts is let through by itself ([TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy), "macOS considerations"), but one that runs as a user, as these do, has been [reported](https://developer.apple.com/forums/thread/772178) not to be. The same note gives the way out, on macOS 15.5 or later: tell macOS the HDHomeRun's address is always allowed, then restart the Mac. Put the device's address in place of `DEVICE_ADDRESS`. The first line is for a Mac on Ethernet and the second for one on Wi-Fi, and each replaces any list already set.

  ```sh
  sudo defaults write com.apple.network.local-network AllowedEthernetLocalNetworkAddresses -array "DEVICE_ADDRESS/32"
  sudo defaults write com.apple.network.local-network AllowedWiFiLocalNetworkAddresses -array "DEVICE_ADDRESS/32"
  ```

- **Channels fail to start with `videotoolbox`.** The hardware encoder has not been tried from a service that starts at boot. Set `ENCODER=x264` to find out whether that is the cause.
- **`caddy-start.log` shows an error.** Caddy could not read your Caddyfile. `caddy validate` says where.
- **`caddy.log` shows the certificate failing.** The challenge cannot get through: see "The outside port and the certificate".

## Checking these files

`ops/validate.sh` checks the Caddyfile with a real Caddy, the service files, the two scripts, and that every setting is listed here and in the example. Run it on the dev Mac or in the cloud, never on the server Mac. It needs Caddy on the `PATH`, or named with `CADDY=`.
