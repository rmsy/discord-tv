# Runbook

For Isaac, once Discord TV is deployed (`docs/deploy.md`). The commands run on the server Mac, apart from the measurements at the end, which run on whichever Mac is being measured.

## Start, stop and restart

The home server runs as the service `system/me.isaacmoore.discord-tv.server`, and Caddy as `…caddy`. Both start with the Mac and start again whenever they exit.

| To                               | Run                                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| Restart the home server          | `sudo launchctl kickstart -k system/me.isaacmoore.discord-tv.server`                           |
| Stop it until you start it again | `sudo launchctl bootout system/me.isaacmoore.discord-tv.server`                                |
| Start it again                   | `sudo launchctl bootstrap system /Library/LaunchDaemons/me.isaacmoore.discord-tv.server.plist` |
| See whether it is running        | `sudo launchctl print system/me.isaacmoore.discord-tv.server \| grep -E "state\|last exit"`    |
| Follow its log                   | `tail -f ~/Library/Logs/discord-tv/server.log`                                                 |

The same lines with `caddy` in place of `server` do the same for Caddy. Run `caddy validate --config ~/.config/discord-tv/Caddyfile --adapter caddyfile` before restarting Caddy after a change.

While the home server is stopped, friends see "The TV is off right now" with your name. The page checks again every 30 seconds by itself, so it comes back without a reload once the server is running. A restart stops the picture for a few seconds for everyone watching.

## Change the passcode

1. Change `PASSCODE` in `~/.config/discord-tv/env`. Letters, digits and hyphens need no quoting in the file or the link.
2. Restart the home server.
3. Send friends the new link: `https://tv.isaacmoore.me/#passcode=<the new passcode>`.

Every old link shows "Sorry, Discord TV is private." from then on.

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

   `state = running` and a recent `listening` line in the log mean it started. A log that ends in `start_failed`, or names a setting, says what stopped it. "If it does not start" in `docs/deploy.md` goes through the usual causes.

4. **Can the outside reach it?** On your phone with Wi-Fi off, open the friend's link. If that plays, the path from outside works and the problem is at their end. If it shows the offline screen, check in this order: `caddy.log` for a certificate that failed to renew, Caddy's service (as in 3, with `caddy`), the router's port forward, and the DNS record for `tv-home.isaacmoore.me`. A computer on the home Wi-Fi may not reach the Mac by its outside address at all, so test from mobile data.

5. **Is the HDHomeRun there?** `curl -m 5 http://<the device's address>/discover.json` should answer at once. The HDHomeRun app shows the signal of each channel: a channel with no signal there has none here either. A channel whose picture stops for 20 seconds is stopped for everyone on it, and they can tune it again once reception is back (D32).

6. **Are the tuners all in use?** The HDHomeRun app shows what each of the four tuners is doing. Each channel that friends watch takes one tuner however many watch it, and so does each TV or app at home. With all four in use, friends can join only the channels already on.

7. **Does the site load?** Open `https://tv.isaacmoore.me/config` in a browser. It should show your name and `https://tv-home.isaacmoore.me`. If it does not, the site needs deploying again (`docs/deploy.md`, step 6), or Cloudflare is having a bad day.

8. **Is something else using the Mac or its upload?** Each friend takes the whole stream of one channel from the Mac's upload. See "What was measured" below for the size of a stream and what four channels cost the Mac.

If none of these finds it, restart the home server and then Caddy, and read what `server.log` says as they start.

### What the server's log says

`server.log` has one line of JSON for each event. The ones that matter when something is wrong:

| Event                     | What happened                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `listening`               | The server started.                                                                                                        |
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

**Not measured yet.** This is filled in from the rehearsal (ticket 42): the home server and the site both on Isaac's dev Mac, the real HDHomeRun, and an iPhone on the home Wi-Fi. Nothing ran on the server Mac, which is a different machine, so its numbers will differ. "Four channels at once" below says how to take the same numbers there.

| What                                             | Measured |
| ------------------------------------------------ | -------- |
| Date, Mac, macOS, ffmpeg                         |          |
| Four channels at once for 30 minutes: CPU        |          |
| The same: memory                                 |          |
| The same: temperature                            |          |
| One stream's size, as each viewer downloads it   |          |
| Delay behind live                                |          |
| Two viewers on one channel, apart                |          |
| iPhone on the home Wi-Fi, 10 minutes             |          |
| A tuner taken at home while four channels are on |          |
| Captions, and a second audio track               |          |
| Home server stopped, then started                |          |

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
