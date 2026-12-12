# Findings: captions end to end

Ticket 2. Measured on December 7 and 8, 2026, on the real HDHomeRun, with the throwaway code in `spikes/captions/`.

**Where it ran.** On Isaac's dev Mac (M2 Max, 8 performance and 4 efficiency cores, macOS 27.2.1), which is where checks run (D19, D28). It is not the machine the server will run on. Whether captions survive does not depend on the machine. Every CPU and timing number below does, and is from the M2 Max. `spikes/captions/measure.sh` repeats the CPU numbers on any Mac in about five minutes.

**With what.** Homebrew ffmpeg 8.0.1, hls.js 1.7.4, Chrome 158, Safari 27.2 on the Mac and on Isaac's iPhone. Channels: 5.1 (MPEG-2, 1080i), 4.1 and 11.1 (MPEG-2), 23.4, 23.5 and 23.6 (H.264, 480i).

## Answers in short

| Question | Answer |
| --- | --- |
| Do captions survive VideoToolbox (`a53cc`) into HLS? | **No.** With `a53cc` on, ffmpeg's VideoToolbox encoder writes a damaged stream: no captions and a picture that mostly cannot be decoded. Both source codecs. It is a known ffmpeg bug with no fix released. |
| Does software x264 carry them? | **Yes**, every caption line, from MPEG-2 and from H.264 channels, with either kind of deinterlacing. |
| What does x264 cost? | 0.75 to 0.85 of a core for one 1080i channel. Four at once measured 3.1 cores and kept up with live. |
| Captions extracted to WebVTT? | Not tested. The ticket asks for it only if x264 also fails. |
| hls.js in desktop Chrome? | **Yes.** They show, turn off and turn on. The page can also draw them itself in the design's look. |
| hls.js in desktop Safari? | **Yes.** They show, turn off and turn on, and stay in full screen. |
| iPhone Safari, iOS 17.1 or later? | **Yes**, with the same hls.js player. They show, turn off and turn on, and stay in full screen, as long as the browser draws them. Captions drawn by the page do not show in the iPhone's full screen. |
| How far behind live with 2 second segments? | 7.4 to 8.8 seconds behind the device, steady. Inside S1's 6 to 10. |
| Tune request to first picture? | 3 to 4 seconds on MPEG-2 channels when ffmpeg studies the input for 1 second (`-analyzeduration`, not in the command below) and the player starts on the first segment. About 6 with ffmpeg's default study, which the H.264 channels need. About 7.5 seconds if the server waits for three segments. |
| Cost of deinterlacing one 1080i channel? | 0.04 of a core with `bwdif`. `yadif` costs 0.45: do not use it. |

## The ffmpeg command that works

The stream from the device arrives on standard input. `$out` is the channel's HLS folder.

```
ffmpeg -hide_banner -loglevel warning \
  -fflags +genpts+discardcorrupt -i pipe:0 \
  -map 0:v:0 -map 0:a:0 \
  -vf "bwdif=mode=send_frame:parity=auto:deint=interlaced" \
  -c:v libx264 -a53cc 1 -preset veryfast -profile:v high \
  -crf 21 -maxrate 8M -bufsize 12M -sc_threshold 0 -pix_fmt yuv420p \
  -force_key_frames "expr:gte(t,n_forced*2)" \
  -c:a aac -b:a 160k -ac 2 \
  -f hls -hls_time 2 -hls_list_size 10 \
  -hls_flags delete_segments+independent_segments+program_date_time+temp_file \
  -hls_segment_filename "$out/seg_%05d.ts" \
  "$out/index.m3u8"
```

What each part is for:

- `-c:v libx264 -a53cc 1` carries the captions. `a53cc` is on by default; it is written out because it is the point.
- `bwdif ... deint=interlaced` deinterlaces interlaced frames and leaves progressive channels (720p) alone. `mode=send_frame` gives one picture per frame (30 a second from 1080i). `mode=send_field` gives 60 a second, keeps captions too, and costs half as much again (see the table).
- `-force_key_frames "expr:gte(t,n_forced*2)"` with `-sc_threshold 0` puts a keyframe every 2 seconds whatever the frame rate, so segments are 2.002 seconds.
- `program_date_time` stamps the playlist with the clock that sync (#35) needs. `temp_file` keeps a player from reading a half-written segment.
- `-fflags +discardcorrupt` drops the damaged packets every tune starts with.
- Audio here is the first track only, mixed down to stereo. Audio tracks are ticket 3's.

Not settled here, and #14's to choose: picture size and bitrate (the command keeps the source size; 1080i came out at about 3.2 Mbit/s on a talk show), and how long ffmpeg studies the input before starting (see "Tune request to first picture").

## VideoToolbox: captions break the stream

`-c:v h264_videotoolbox -a53cc 1` was run on 75 seconds of 5.1 and 70 seconds of 23.5 and 23.4.

- ffmpeg logs `Unexpected end of SEI NAL Unit parsing type.` again and again and carries on.
- From 5.1, 234 of 2259 frames of the result can be decoded. From 23.5 and 23.4 ffprobe cannot read the result at all. No caption can be read back from any of them.
- With `-a53cc 0` the same encoder is fine: every frame decodes, and there are no captions.
- `-bf 0`, `-realtime 1` and removing the deinterlacer change nothing.

The cause is in ffmpeg, not in macOS. VideoToolbox writes a small message (SEI) of its own on every keyframe. ffmpeg tries to add the caption data to that message, misreads where it ends, and damages the keyframe. Everything up to the next good keyframe is then lost. It is reported upstream with a fix proposed in August 2026 ([FFmpeg pull request 24056](https://code.ffmpeg.org/FFmpeg/FFmpeg/pulls/24056), "write A53 data in standalone SEI"). As of December 6, 2026 ffmpeg's master branch still has the faulty code (`find_sei_end` in `libavcodec/videotoolboxenc.c`), so no release fixes it, and upgrading Homebrew's ffmpeg to 9.1 would not help. ffmpeg 9 was not tested here.

VideoToolbox without captions costs a third of x264 (0.26 against 0.75 of a core for 1080i). If CPU ever becomes the limit, the two ways back to it are a fixed ffmpeg, or captions sent beside the video as WebVTT. Neither is needed today.

### VideoToolbox, as ticket 14 runs it

Issue 92. Measured on December 12, 2026, on the dev Mac (M2 Max, macOS 27.2.1) with Homebrew ffmpeg 9.1. The home server ran with `ENCODER=videotoolbox`, so the command was the one `server/core/ffmpeg-args.ts` builds, with a live channel on its standard input. It passes `-a53cc 0`, so this says nothing about captions on ffmpeg 9.1: they were not tried. Each channel ran for about 80 to 90 seconds, and the video segments ffmpeg wrote were copied before it deleted them. The Mac was busy with other work at the time. The rehearsal had already run the same command with ffmpeg 8.0.1 on four channels for 31 minutes, twice, without an error (`docs/runbook.md`, "What was measured"). None of those four is H.264, so the run on 23.5 here is the only one of that kind.

| Question | 5.1 (MPEG-2, 1080i, two audio tracks) | 23.5 (H.264, 480i, one) |
| --- | --- | --- |
| Does ffmpeg start, and does every picture decode? | Yes: every picture of 45 segments, no errors | Yes: every picture of 40 segments, no errors |
| One key frame in each segment, at its start? | Yes, in all 45 | Yes, in all 40 |
| Segment length | 2.002 s (60 pictures), and 1.969 s (59) for 2 of the 45 | The same, for 2 of the 40 |
| CPU | 0.20 of a core | 0.10 of a core |
| Plays through hls.js? | Yes, in Chrome 159, Safari 27.2 and Playwright's WebKit 27.2 | Yes, in Chrome and WebKit. Not tried in Safari |
| Changing the audio track? | Yes, in all three: the second track's segments loaded and the picture kept playing | Only one track |

- **The 59 picture segments are expected.** A key frame is forced at the first picture at or after every even second, and 60 pictures last 2.002 seconds, so about one segment in 17 comes out a picture shorter to catch up. x264 does the same with a test picture at the same rate.
- **`-g 250` is needed.** With the same test picture, VideoToolbox put a key frame every 12 pictures without it, and only the forced ones with it.
- **CPU** agrees with the rehearsal, which averaged 0.19 of a core for each channel. The 0.26 above was ffmpeg 8.0.1 on a capture, without `-g 250` and with the first audio track only. Which of those makes the difference was not looked into.
- **Playing** was read from the site's engine on its development page, with the sound muted: 1920 by 1080 on 5.1, no dropped pictures and no errors. Chrome and WebKit ran without a window. All three settled 8.0 to 8.1 seconds behind the home server's clock. Nobody listened to the sound.
- **Safari** on the Mac was driven by `safaridriver`, on 5.1 only: 30 seconds on the first audio track and 35 on the second. In a first try the picture paused whenever Safari counted its window as hidden, so the run was repeated with the window in view throughout.

Nothing in `server/core/ffmpeg-args.ts` had to change.

## x264: captions survive

The check: pull the caption text out of the capture and out of the HLS result with ffmpeg, and compare line by line.

| Capture | Caption lines in | Lines missing after x264 |
| --- | --- | --- |
| 5.1, MPEG-2 1080i, 75 s | 40 | 0 (one picture per frame), 0 (one per field), 0 (scaled to 720) |
| 23.5, H.264 480i, 70 s | 34 | 0 (per frame), 0 (per field) |
| 23.4, H.264 480i, 70 s | 16 | 0 |

23.6 showed no captions during its 70 seconds, so it proves nothing either way.

### CPU, on the M2 Max

Cores means CPU seconds used per second of video: 1.00 is one core kept busy.

| Channel | Output | x264 `veryfast` | VideoToolbox, no captions |
| --- | --- | --- | --- |
| 5.1, 1080i | 1080p, 30 a second | **0.75** | 0.26 |
| 5.1, 1080i | 1080p, 60 a second (`send_field`) | 1.12 | 0.36 |
| 5.1, 1080i | 1080, not deinterlaced | 0.70 | 0.19 |
| 5.1, 1080i | 720p, 30 a second | 0.42 | not measured |
| 5.1, 1080i | 720p, 60 a second | 0.66 | not measured |
| 23.5, 480i | 480p, 30 a second | 0.14 | 0.07 |
| 23.5, 480i | 480p, 60 a second | 0.22 | not measured |
| 23.4, 480i | 480p, 30 a second | 0.21 | not measured |

**Four at once.** Four copies of the 5.1 capture transcoded together at live speed (x264, 1080p, 30 a second) for 75 seconds: each used 0.77 of a core, 3.1 cores in all out of 12, and all four held 1.0x speed with no dropped frames. Other threads were also using the Mac at the time. One ffmpeg held about 625 MB of memory. A live 1080i channel left running for 8 minutes averaged 0.85 of a core.

So four 1080i channels cost about a quarter of this Mac, and most channels (480i sub-channels) cost a fifth of that. The server is a different Mac; #42's runbook says how Isaac takes the same numbers there.

### Deinterlacing

Decoding 5.1 and deinterlacing it, with no encoder:

| Step | Cores |
| --- | --- |
| Decode MPEG-2 1080i only | 0.06 |
| Decode and `bwdif`, one picture per frame | 0.10 |
| Decode and `bwdif`, one picture per field | 0.14 |
| Decode and `yadif`, one picture per frame | 0.51 |

`bwdif` adds 0.04 of a core per 1080i channel, or 0.08 at 60 pictures a second. `yadif` costs more than ten times as much on this Mac.

## Browsers

The test page is `spikes/captions/index.html`, played from a live x264 transcode of 5.1.

**Chrome 158, hls.js.** Captions show over the picture. Setting the text track to hidden turns them off while they keep loading; showing turns them back on. With `renderTextTracksNatively: false` hls.js hands each caption to the page instead, and the page drew them centred on a 75% black box, as in Player-idle. Captions from an H.264 channel (23.5) show the same way.

**Safari 27.2 on the Mac, hls.js.** Isaac looked on December 8: captions show over the picture, turn off and on, and stay in full screen. Captions drawn by the page show, and turn off and on, but not in full screen or picture in picture: the page's box stays behind in the page where the video was. An earlier run on live 5.1 played at 1920 by 1080, 6.3 to 8 seconds behind the playlist clock.

**Safari 27.2 on the iPhone, hls.js.** Isaac looked on December 8, on the home Wi-Fi. The picture started by itself with captions over it. They turn off and on, and they stay in full screen. With captions drawn by the page everything is the same except full screen, where they do not show. hls.js ran through ManagedMediaSource (`Hls.isSupported()` is true, `ManagedMediaSource` is present), which is the iOS 17.1 path. No stalls were reported.

What Isaac's two checks played was a 20 second piece of 23.5 that an earlier run had left in the spike's folder, not a channel tuned at that moment: the test page opened the first name in its list. The piece came through the same x264 command and has two caption tracks, so the caption answers stand. The page showed "English" and kept the second track hidden on both devices. The check says nothing about minutes of live playing on the phone, or the phone's delay behind live. That is #42's ten minute watch.

### What #27 and #22 need to know about hls.js

- No multivariant playlist is needed. hls.js reads the captions from the video itself.
- **A caption track appears only when the first caption arrives**, 1.3 to 1.9 seconds into playback in these runs, and never on a channel or programme without captions. The page cannot know at the start whether a channel has captions. Until a track appears the menu can only offer "Off".
- **A channel can have more than one caption track.** 23.5 carries two, with different text. hls.js names them from its own settings, not from the broadcast: the first is "English" (`en`), the second here was "Unknown CC" (`captionsTextTrack1Label` to `captionsTextTrack4Label`). The broadcast does not say what language each is.
- **Chrome turns a second caption track on by itself** a moment after hls.js adds it, so both drew at once on 23.5. How this was pinned down: every write to the track's mode from a script was traced, and the only writes were the page's own, to "hidden"; the mode still became "showing". hls.js 1.7 adds its caption tracks as `<track>` elements (the video held two of them), and the browser runs its own track selection on those. The engine has to set every track's mode again whenever the track list reports a change, as the test page does, or draw the captions itself, where the browser's choice no longer matters.
- **Live captions are roll-up captions**: up to three rows on screen at once, each row its own cue, uppercase, moving up as new text arrives. Commercials use pop-on captions in mixed case. "One centred line" (#27) has to decide what to do with three rows: the spike drew every row that was current. In the browser's own drawing the rows keep the broadcast's position, low and to the left.
- Drawing the captions in the page (`renderTextTracksNatively: false`, the `CUES_PARSED` event) is the only way to get the design's look exactly. **Page-drawn captions do not show in the iPhone's full screen**, nor in picture in picture or the video's own full screen in Safari on the Mac. Full screen on an iPhone is the video alone in the system's player: Safari on iPhone can make only a video element full screen, never the box around it ([WebKit bug 206854](https://bugs.webkit.org/show_bug.cgi?id=206854), still open on iOS 27). Captions the browser draws from hls.js's text tracks do show there. On a desktop the player can put its own box in full screen, captions included; the test page did not, because it used the video's own full screen button.
- So the engine needs the browser-drawn tracks at least in the iPhone's full screen. Whether they also show in picture in picture was not checked. The simplest player uses them everywhere and styles them with `::cue` as near to the design as the browser allows. The other way is page-drawn captions in the page and browser-drawn ones in full screen. Which one is #27's to choose, and a choice Isaac may want to see.
- hls.js sat 6.2 to 7.6 seconds behind the playlist clock with its default of three segments back from the newest, and did not drift over 7.5 minutes.

## How far behind live

Chrome's picture was 6.2 seconds (one run, 7.5 minutes) and 7.6 seconds (another) behind the clock ffmpeg stamps on the playlist. That clock starts when ffmpeg's first picture leaves the encoder, 1.2 seconds after the device's first bytes with the short study time below. So the picture is **7.4 to 8.8 seconds behind what the device sends**. The delay inside the device and the broadcast chain is not included and was not measured.

With ffmpeg's default study time the playlist clock starts 3 to 5 seconds late instead of 1.2, and a page that trusts it would read 3 to 5 seconds too close to live. Sync (#35) compares viewers with each other, so this does not put them out of step, but the delay shown or targeted against the server's clock is off by that much.

## Tune request to first picture

Seconds after the request to the device. "Study" is `-analyzeduration`, the longest ffmpeg may look at the input before it starts; its default is 5 seconds.

| Channel | Study | First bytes | 1 segment | 2 segments | 3 segments |
| --- | --- | --- | --- | --- | --- |
| 5.1, MPEG-2 1080i | default | 0.43 | 3.83 | 5.26 | 7.49 |
| 5.1 | 1 s | 0.44 | 3.44 | 5.35 | 7.36 |
| 4.1, MPEG-2 720p | default | 0.46 | 5.41 | 5.63 | 6.63 |
| 4.1 | 1 s | 0.45 | 2.75 | 5.09 | 6.67 |
| 11.1, MPEG-2 1080i | 1 s | 0.41 | 2.87 | 5.11 | 7.15 |
| 23.5, H.264 | default | 0.44 | 5.84 | 5.94 | 7.38 |
| 23.5 | 1 s | 0.49 | 3.26 | 5.68 | 7.48 |
| 23.4, H.264 | default | 0.60 | 5.89 | 6.02 | 7.70 |
| 23.6, H.264 | default | 0.78 | 5.81 | 5.93 | 7.91 |

- The device answers in 0.4 to 0.8 seconds.
- **Three segments take about 7.5 seconds whatever the setting**, because 6 seconds of picture have to arrive first.
- **One segment takes about 3 seconds with a 1 second study, and 4 to 6 with the default.**
- **In Chrome**, with the page asking for the playlist every 250 ms: first picture 2.83 and 3.93 seconds after the request on 4.1 (two runs) and 2.97 on 11.1 (1 second study), and 6.23 on 23.5 (default). All but the 2.83 were taken with an earlier test page that rebuilt its player on every try, which can add up to 0.3 seconds. A player started this early plays 2 to 4 seconds behind the device with almost nothing buffered. It stalled once on 11.1 and then held. Nothing moved it back to the 6 to 10 second target: that is sync's job (#35).
- **A 1 second study is not safe on the H.264 channels.** Their keyframes are up to 10 seconds apart on 23.4 and 5 on 23.6 (2 on 23.5). When the study ends before a keyframe, ffmpeg logs `Could not find codec parameters for stream 0 ... unspecified size` and one of three things followed: it exited at once (23.4), it kept running but guessed twice the frame rate and filled the stream with repeated frames (23.6), or it was fine (23.4, 23.5 and 23.6 on other tries). ffmpeg does not always exit, so the supervisor cannot rely on the exit code alone. The broken 23.6 start had no segment in its playlist after 20 seconds.
- On MPEG-2 the same message appeared once (11.1) and the stream was fine, so the message alone does not mean a failed start either.
- A 12 second study (`-analyzeduration 12000000 -fpsprobesize 0`) made every H.264 tune take 13 seconds and MPEG-2 tunes about 4.5, so a long study is not a free fix.

## Tickets this changes

- **#14 ffmpeg arguments.** The Mac variant is x264, the same as CI. There is no working VideoToolbox variant with captions; if one is kept behind configuration (D21) it must pass `-a53cc 0` and it has no captions. Use the command above. Use `bwdif`, not `yadif`. Give `-analyzeduration` by input codec, which the lineup's `VideoCodec` gives: about 1 second for MPEG-2, ffmpeg's default for H.264. Its pull request should say the Mac moved to x264, as the ticket asks.
- **#17 Transcode supervisor.** "Ready" after one segment gives a picture in 3 to 4 seconds; after three, about 7.5. A start can fail without ffmpeg exiting (a 1 second study on an H.264 channel), and neither the exit code nor `Could not find codec parameters` on the log tells a bad start from a good one. The cure is #14's study time by codec. The supervisor's own guard is the one it already needs: no segment within a fixed time means the start failed. One 1080 ffmpeg holds about 625 MB.
- **#22 Captions and audio menu.** Caption entries can only come from tracks that have appeared, so the list can grow a second or two after a channel starts, and can hold a track with no known language. The fixtures' labels ("English") are hls.js settings, not broadcast data.
- **#27 Video engine.** Everything under "What #27 and #22 need to know about hls.js". hls.js plays on the iPhone with captions. Captions in the design's exact look cannot show in the iPhone's full screen.
- **#35 Sync.** The playlist clock runs 1.2 to 5 seconds behind the device depending on ffmpeg's study time.
- **#42 Rehearsal.** x264 is the encoder, so its four-channel CPU measurement matters, and so does the note for Isaac on taking the same numbers on the server. The number to compare with is 3.1 cores of 12 on the M2 Max for four 1080i channels.
- **`docs/architecture.md`**, "The stream": the "until the checks" line can now say the Mac variant is x264 because ffmpeg's VideoToolbox encoder cannot carry captions. `docs/requirements.md` D21 says "VideoToolbox on the Mac". Both are outside this ticket's files.

## Repeating it

See `spikes/captions/README.md`. Captures and transcoded video stay out of the repo (D22).
