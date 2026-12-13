# Runbook

For Isaac, once Discord TV is deployed (`docs/deploy.md`). The commands run on the server Mac, apart from the measurements at the end, which run on whichever Mac is being measured.

## Start, stop and restart

The home server runs as the service `system/me.isaacmoore.discord-tv.server`, and Caddy as `…caddy`. Both start with the Mac and start again whenever they exit. A third, `…logs`, starts once an hour to keep the logs small, and a fourth, `…update`, every 5 minutes to update the home server ("Updates" below).

| To                               | Run                                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| Restart the home server          | `sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.server`                           |
| Stop it until you start it again | `sudo launchctl bootout system/me.isaacmoore.discord-tv.server`                                |
| Start it again                   | `sudo launchctl bootstrap system /Library/LaunchDaemons/me.isaacmoore.discord-tv.server.plist` |
| See whether it is running        | `sudo launchctl print system/me.isaacmoore.discord-tv.server \| grep -E "state\|last exit"`    |
| Follow its log                   | `tail -f ~/Library/Logs/discord-tv/server.log`                                                 |

The same lines with `caddy` in place of `server` do the same for Caddy. A service you stop stays stopped until you start it again or the Mac starts. Run `caddy validate --config ~/.config/discord-tv/Caddyfile --adapter caddyfile` before restarting Caddy after a change.

The updater, `ops/update.sh`, starts nothing while the home server is stopped: it waits until the server answers. So a server you stop stays stopped.

While the home server is stopped, friends see "The TV is off right now" with your name. The page checks again every 30 seconds by itself, so it comes back without a reload once the server is running. A restart stops the picture for a few seconds for everyone watching.

## Updates

The home server updates itself to the newest commit of main whose CI passed, only when nobody is watching ("Updates" in `docs/deploy.md`). Each run writes a line to `update.log`:

```sh
tail ~/Library/Logs/discord-tv/update.log
```

| It says                           | What to do                                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `up to date at …`                 | Nothing.                                                                                                                         |
| `… watching: waiting …`           | Nothing: it updates once nobody is. To update now anyway, update by hand.                                                        |
| `… changes what you copy by hand` | Update by hand ("Update by hand" in `docs/deploy.md`). It carries on by itself after that.                                       |
| `updated from … to …`             | Nothing.                                                                                                                         |
| `did not say listening`           | It went back to the commit before, and tries again later. Read `server.log` from that time to see why the new one did not start. |
| `could not be installed`          | It went back to the commit before, and tries again later. The lines before say why.                                              |
| anything else                     | "If it does not start" in `docs/deploy.md`.                                                                                      |

To turn it off: `sudo launchctl bootout system/me.isaacmoore.discord-tv.update`. It stays off until you bootstrap it again or the Mac starts.

## Which version is running

Every answer from the home server names the commit it runs in a `Home-Server-Version` header, with or without the passcode, so anyone can check from anywhere:

```sh
curl -sI https://tv-home.isaacmoore.me/channels | grep -i home-server-version
```

It is read with `git rev-parse HEAD` in the checkout once, as the server starts, so it is the commit the running server started from, not one checked out since, and it does not show files changed by hand in the checkout. On the server Mac the latest `listening` line in `server.log` has it as `version`. A server that could not read it sends no header, logs `version_unknown` as it starts and `version` null in `listening`. A server from before issue 368 sends no header and has no `version` in its `listening` line.

## Change the passcode

1. Change `PASSCODE` in `~/.config/discord-tv/env`. Letters, digits and hyphens need no quoting in the file or the link.
2. Restart the home server.
3. Send friends the new link: `https://tv.isaacmoore.me/#passcode=<the new passcode>`. Links sent earlier with `?passcode=` in place of `#passcode=` work as well.

Every old link shows "Sorry, Discord TV is private." from then on.

Once the page opens, it keeps the passcode in that browser and takes it out of the address bar. A browser that refuses to keep anything leaves it there. The bare address keeps working in that browser, but a friend who copies the address bar gets a link without the passcode, which shows "Sorry, Discord TV is private." to anyone else. Send new friends the link itself.

## The logs

The logs are in `~/Library/Logs/discord-tv/`.

| File              | What is in it                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `server.log`      | The home server: one line of JSON for each event. No passcode, and nothing about who asked. |
| `caddy.log`       | Caddy: certificates, and requests that failed.                                              |
| `caddy-start.log` | What Caddy says before it has read your Caddyfile, such as why it could not.                |
| `rotate.log`      | A line for each time a log could not be rotated. Empty when all is well.                    |
| `update.log`      | The updater: a line for each check every 5 minutes, and what each update did.               |

With `SENTRY_DSN` set (install step 7 in `docs/deploy.md`), the home server also reports to Sentry, project `discord-tv-server` in the `moore-media` organization, which you can read from anywhere:

- **Issues**: an error a request ran into, and a crash, each with the commit it ran (its release).
- **Logs**: every warning and error line of `server.log`, and its `listening`, `transcode_started`, `transcode_stopped` and `guide_downloaded` lines. Search them by event, such as `transcode_failed`.
- **Traces**: what each request a page made did and how long it took, with the server's requests to the HDHomeRun inside it. Not the picture's playlists and segments, logos or the event stream, and one heartbeat in ten.

No passcode, `DeviceAuth`, friend's address, browser or header goes there.

`server.log` and `caddy-start.log` once an hour, and `update.log` at each check, are set aside and compressed if they are over 10 MiB, and five old ones are kept: `server.log.1.gz` is the newest. Caddy does the same for `caddy.log` by itself. Read an old one with `gzip -dc`. "What the server's log says" below lists the events that matter when something is wrong.

## When a friend says it is down

Start with what their screen says. Each message points at a different part.

| They see                             | It means                                                               | Go to                    |
| ------------------------------------ | ---------------------------------------------------------------------- | ------------------------ |
| "The TV is off right now"            | Their browser cannot reach the home server.                            | 1, 2, 3, 4               |
| "Sorry, Discord TV is private."      | Their link's passcode is not the current one.                          | Send them the link again |
| "7.1 isn't available right now"      | That channel gave no picture: no signal, a failed tune, or it stopped. | 5, 6                     |
| A channel they want can't be picked  | Every tuner is in use and nobody is on that channel.                   | 6                        |
| A blank page, or the browser's error | The site itself did not load.                                          | 7                        |
| A picture that stops and starts      | Their connection, or the Mac's upload, cannot keep up.                 | 8                        |

1. **Does the home server answer?** This asks it for the channel list the way a page does, with the passcode read from the settings. It expects a passcode without quotes in the file, as "Change the passcode" suggests:

   ```sh
   passcode=$(sed -n 's/^PASSCODE=//p' ~/.config/discord-tv/env)
   curl -s -m 5 -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $passcode" http://127.0.0.1:8080/channels
   ```

   `200` means the home server is fine, and the problem is between it and your friend: go on to 4. `401` means the passcode in the file is not the one the server started with: restart it. `000` means no answer: go on to 2.

2. **Is the Mac awake and on the network?** If you cannot reach it at all, start there.

3. **Is the home server running?**

   ```sh
   sudo launchctl print system/me.isaacmoore.discord-tv.server | grep -E "state|last exit"
   tail -n 20 ~/Library/Logs/discord-tv/server.log
   ```

   `state = running` and a recent `listening` line in the log mean it started. Away from the Mac, Sentry's `discord-tv-server` logs show the same `listening` line, and its issues any error ("The logs" above). A log that ends in `start_failed`, or names a setting, says what stopped it. "If it does not start" in `docs/deploy.md` goes through the usual causes.

4. **Can the outside reach it?** On your phone with Wi-Fi off, open the friend's link. If that plays, the path from outside works and the problem is at their end. If it shows the offline screen, check in this order: `caddy.log` for a certificate that failed to renew, Caddy's service (as in 3, with `caddy`), the router's port forward, and the DNS record for `tv-home.isaacmoore.me`. A computer on the home Wi-Fi may not reach the Mac by its outside address at all, so test from mobile data.

5. **Is the HDHomeRun there?** `curl -m 5 http://<the device's address>/discover.json` should answer at once. If it answers there while the home server's latest device errors in `server.log` (`lineup_refresh_failed`, every 10 minutes, or `transcode_failed`) name `EHOSTUNREACH`, macOS is keeping the home server off the home network. A server started by hand, as from a Claude session on the dev Mac, gets this for good once what started it has exited, and a restart cures it (issue 313). If a restart does not, follow "`server.log` says the device cannot be reached" in `docs/deploy.md`. The HDHomeRun app shows the signal of each channel: a channel with no signal there has none here either. A channel whose picture stops for 20 seconds is stopped for everyone on it, and they can tune it again once reception is back (D32).

6. **Are the tuners all in use?** The HDHomeRun app shows what each of the four tuners is doing. Each channel that friends watch takes one tuner however many watch it, and so does each TV or app at home. With all four in use, friends can join only the channels already on.

7. **Does the site load?** Open `https://tv.isaacmoore.me/config` in a browser. It should show your name and `https://tv-home.isaacmoore.me`. If it does not, the latest "Deploy the site" run in the repository's Actions tab shows what was deployed, and a deploy that broke it can be rolled back on Cloudflare ("The site" under "Update" in `docs/deploy.md`). Or Cloudflare is having a bad day.

8. **Is something else using the Mac or its upload?** Each friend takes the whole stream of one channel from the Mac's upload. See "What was measured" below for the size of a stream and what four channels cost the Mac.

If none of these finds it, restart the home server and then Caddy, and read what `server.log` says as they start.

### What the server's log says

`server.log` has one line of JSON for each event. The ones that matter when something is wrong:

| Event                     | What happened                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `listening`               | The server started. `version` is the commit it runs.                                                                       |
| `version_unknown`         | The server could not read its commit with git, so its answers do not say which version it is. It starts all the same.      |
| `start_failed`            | The server could not start, for one because the HDHomeRun did not answer. launchd tries again every 10 seconds.            |
| `transcode_failed`        | A channel could not be started, or stopped while on. The line names the channel and the reason.                            |
| `transcode_start_failed`  | A channel could not start because of something other than the HDHomeRun, such as ffmpeg or its folder. The line says what. |
| `channel_lost`            | A channel that was on ended by itself, and its viewers were told.                                                          |
| `home_tuners_changed`     | A TV or app at home took or freed a tuner.                                                                                 |
| `status_poll_failed`      | The server could not read which tuners are in use. `status_poll_recovered` follows when it can.                            |
| `lineup_refresh_failed`   | The server could not read the HDHomeRun's channel list again. It keeps the list it had.                                    |
| `guide_download_failed`   | The guide could not be downloaded. The old guide is kept, and it tries again later.                                        |
| `request` with status 401 | A request with a wrong or old passcode.                                                                                    |

## What was measured

From the rehearsal (ticket 42) on the evening of 8 December 2026 and the morning of 9 December: the home server and the site both on Isaac's dev Mac, with the real HDHomeRun. Nothing ran on the server Mac, which is a different machine, so its numbers will differ. "Four channels at once" below says how to take the same numbers there.

The dev Mac is a MacBook Pro with an M2 Max (12 cores, 64 GB) on macOS 27.2.1, with ffmpeg 8.0.1, Node 22.23 and an HDHomeRun FLEX 4K. The four channels were 5.1, 11.1 and 13.1, which are 1080i MPEG-2, and 4.1, which is 720p. The Mac was busy with other apps at the time, Docker among them, and was about half idle.

| What                                                            | Hardware encoder (`videotoolbox`, what the server Mac runs) | Software encoder (`x264`, carries captions)           |
| --------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------- |
| How long                                                        | 31 minutes, twice                                           | 6 minutes, then 40 with the iPhone                    |
| Errors: failed playlists, segments, heartbeats or log warnings  | None in about 7,000 segments                                | None in about 1,200 segments                          |
| From asking for a channel to its picture                        | 4.7 to 4.8 s                                                | 4.7 to 5.6 s                                          |
| CPU, each channel                                               | 0.19 of a core on average (0.11 to 0.27)                    | 0.72 (0.49 to 0.91)                                   |
| CPU, four channels together                                     | 0.76 of a core on average (at most 0.83)                    | 2.87 (at most 3.00)                                   |
| CPU, the home server itself                                     | 0.07 of a core                                              | 0.06                                                  |
| Memory, each channel's ffmpeg                                   | 87 to 163 MB                                                | 291 to 624 MB                                         |
| Memory, the home server                                         | 168 to 205 MB                                               | 137 to 186 MB                                         |
| CPU temperature, plugged in                                     | 66 to 78 °C, 72 on average. No thermal warning from macOS   | 68 to 95 °C, 80 on average, with two to four channels |
| One viewer's stream, picture and one audio track, 1080i channel | 5.6 to 5.9 Mbit/s                                           | 4.0 to 4.5 Mbit/s                                     |
| The same, 720p channel                                          | 5.7 Mbit/s                                                  | 2.4 Mbit/s                                            |
| Picture behind the home server's clock, settled                 | 8.0 s                                                       | 8.0 s                                                 |
| Two viewers on one channel, apart (Chromium)                    | 23 to 29 ms                                                 | 5 to 11 ms                                            |

What the numbers mean:

- **Four channels are easy for the dev Mac** with either encoder: the hardware encoder used under a tenth of it, and x264 about a quarter.
- **Upload is the limit, not the Mac.** Every viewer downloads their own copy of the stream, about 6 Mbit/s with the hardware encoder. Ten viewers need about 60 Mbit/s of the home upload, and 100 Mbit/s carries about 16. There is no limit on viewers: past what the upload carries, everyone's picture may stall (decided 9 December, issue 292).
- **Delay behind live.** The page plays 8.0 seconds behind the home server's clock. ffmpeg writes each piece of picture 1.0 to 1.3 seconds before that clock says it ends (0.2 to 1.1 s with x264), so the picture is about 9.2 seconds behind the moment the Mac encoded it, plus whatever the broadcast and the HDHomeRun add. Not yet compared with the HDHomeRun app side by side.
- **The first viewer of a channel** starts about 3 seconds behind the server's clock rather than 8, and plays slightly slow for about 50 seconds until it is 8 behind. A viewer joining a channel already on settles in about 8 seconds.

What else was checked:

| Check                                                  | Result                                                                                                                                                                                                                                               |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A fifth channel while four are on                      | Refused at once, offering the four that are on. The channel list said the same.                                                                                                                                                                      |
| A channel left by its last viewer                      | Its ffmpeg stopped at once, and its tuner was free on the HDHomeRun within 30 seconds.                                                                                                                                                               |
| Captions (x264)                                        | On 5.1, words on screen 2.3 seconds after the page opened, a new line about every second. On the iPhone too.                                                                                                                                         |
| A second audio track                                   | Changing track keeps the picture playing, on the iPhone too. On most channels the second track carries the same English sound. On 5.1 the Spanish track was silent for about 30 seconds, then carried English. 13.1 also lists "Descriptive audio".  |
| Home server stopped                                    | "The TV is off right now" and "Feel free to reach out to Isaac." showed 2 seconds later. Every ffmpeg stopped with the server.                                                                                                                       |
| Home server started again                              | The page found it at its next check, by itself, and the picture played 21 seconds after the server was up, 5 of them tuning. So a restart costs viewers at most about 30 seconds plus a tune.                                                        |
| iPhone on the home Wi-Fi, about 30 minutes             | Changing channel, the guide, captions, the audio menu, turning sideways and the no signal prompt all worked. The picture and sound stutter for about half a second every 7 to 14 seconds, on every channel: issue 295. Also issues 293, 294 and 296. |
| A tuner taken in the HDHomeRun app, the other three on | Within a second, every page could join only the three channels on, and the rest were greyed out on the iPhone. Asking for another was refused. When the app let go, everything came back.                                                            |
| A channel with no signal (8.1 that morning)            | "8.1 isn't available right now" after 10 seconds, the time the HDHomeRun takes to say so.                                                                                                                                                            |

## Checks to run yourself after you deploy

These need the deployed site, the outside path or the server Mac, so the rehearsal could not cover them.

1. **A friend outside the home network.** Send one friend the link. They open it, unmute, change channel, open the guide, and watch for a few minutes. Check that the top bar's count goes up while they watch.
2. **An iPhone on mobile data.** Turn Wi-Fi off on your phone and open the link. Unmute, change channel, turn the phone sideways and back, and change the audio track on a channel that has two.
3. **Four channels at once on the server Mac.** Open the link in four browser tabs, on another computer or on several devices, and put each on a different channel. Take the numbers as below, and compare them with the rehearsal's.

### Four channels at once

While the four channels play, run this in Terminal on the Mac being measured. It takes a reading once a minute for 30 minutes and keeps them in two files in your home folder.

```sh
macmon pipe -s 30 -i 60000 > ~/discord-tv-temperature.jsonl &
for minute in $(seq 30); do
  date +%T
  ps -A -o %cpu=,rss=,command= | grep -E '[f]fmpeg|[i]ndex\.ts'
  sleep 60
done | tee ~/discord-tv-cpu.txt
```

- `discord-tv-cpu.txt` has every ffmpeg and the home server. `%cpu` is a share of one core, so 100 is a whole core; `rss` is memory in kilobytes.
- `discord-tv-temperature.jsonl` has one reading of [macmon](https://github.com/vladkens/macmon) a line (`brew install macmon` first). `temp.cpu_temp_avg` is the CPU's average temperature in degrees Celsius, and `memory.pressure_level` is 0 while memory is fine.

The share of the Mac's upload that the four streams take is in Activity Monitor's Network tab, under "Data sent/sec".
