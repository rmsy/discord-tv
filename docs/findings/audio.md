# Findings: audio tracks

Ticket 3. Which channels carry more than one audio track, and proof that the tracks can be packaged as HLS and switched in the browser. Read early on December 8, 2026 (about 09:00 to 10:00 UTC, 3 to 4 in the morning at home) from the Mac Isaac works on, on the home network, one tuner at a time.

Used: the HDHomeRun FLEX 4K on firmware 20261204, ffmpeg 8.0.1, hls.js 1.7.4, Google Chrome 158, and the WebKit that Playwright 1.65.2 installs (it reports Safari 27.2) on macOS 27.2.1.

The scripts are in `spikes/audio/`. No broadcast was kept: captures and HLS output went to a temporary folder outside the repo. `spikes/audio/probe-results.json` holds the raw table.

## The short version

- **20 of the 63 channels that answered carry more than one audio track.** 16 have two and the four PBS channels (13.1 to 13.4) have three. The other 43 have one.
- Every track is AC-3 at 48 kHz, either 5.1 or stereo. Nothing else is on the air here.
- 22 channels could not be read: 21 answered "no signal" on two tries about half an hour apart, and 8.1 was not tried.
- **Packaging works.** One audio only rendition per broadcast track, made with ffmpeg's `-var_stream_map`, plays in hls.js with fMP4 segments and with MPEG-TS segments.
- **ffmpeg's own master playlist loses the labels.** It names every rendition `audio_1`, `audio_2`, and has no way to mark one as descriptive. The language code does survive. The server should write the master playlist itself. It is a few lines and does not change while the channel runs.
- **Switching works in hls.js**, in Chrome and in WebKit. The new track is heard about 0.3 seconds after the request, the picture never stops, the position behind live does not move, and captions keep arriving.
- **Switching works in Safari's own player on the Mac** (WebKit, not hls.js). Label, language and "descriptive" all arrive. Each switch leaves playback 0.03 to 0.09 seconds further behind.
- **An iPhone was not to hand**, and the iPhone simulator needs Isaac to allow it. The phone is left for #42.
- **The labels describe the slot, not what is in it.** "Descriptive" is marked in three different places and ffmpeg reads only one of them. One channel has two tracks both tagged English, two have a track tagged `mul`, and 33.1's second track was digital silence when measured.
- **ffmpeg has to be told the exact number of audio tracks before it starts.** Naming one the channel does not have stops it with an error. The track list is in the first 50 KB of the stream.
- Ticket 2's caption carrying command works unchanged with the audio options added.

## Answers

### The audio streams on every regular channel

"Regular" is the 85 channels friends see: the lineup less ATSC 3.0 and the unnamed channels. Each was tuned by `/auto/v<number>` for 5 seconds and read two ways: with ffprobe, for what ffmpeg will see, and from the program map table (PMT) in the stream, for what the station declared. `spikes/audio/probe.py` does both.

A cell reads language, layout, bit rate. All are AC-3 at 48 kHz.

| Channel | Name | Tracks | Track 1 | Track 2 | Track 3 |
| --- | --- | --- | --- | --- | --- |
| 2.1 | KDTN-DT | 2 | eng, 5.1, 384k | eng, stereo, 128k |  |
| 2.2 | KDTN-ES | 1 | eng, stereo, 384k |  |  |
| 4.1 | KDFW-DT | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 4.2 | KDFW D2 | 2 | eng, stereo, 192k | spa, stereo, 128k |  |
| 4.3 | Heroes | 1 | eng, stereo, 160k |  |  |
| 4.4 | GREAT | 1 | eng, stereo, 160k |  |  |
| 4.5 | Nosey | 1 | eng, stereo, 160k |  |  |
| 5.1 | KXAS-HD | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 5.2 | COZI-TV | 1 | eng, stereo, 192k |  |  |
| 5.3 | CRIMES | 1 | eng, stereo, 192k |  |  |
| 5.4 | Oxygen | 1 | eng, stereo, 192k |  |  |
| 8.1 | WFAA | not tuned | | | |
| 8.2 | AccuWX | no signal | | | |
| 8.3 | Crime | no signal | | | |
| 8.4 | Quest | no signal | | | |
| 8.5 | ShopLC | no signal | | | |
| 8.8 | WFAA-HD | 2 | eng, 5.1, 384k | spa, stereo, 192k. **Descriptive**: AC-3 descriptor |  |
| 8.9 | Crime | no signal | | | |
| 11.1 | KTVT | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 11.2 | StartTV | 1 | eng, stereo, 192k |  |  |
| 11.3 | DABL | 1 | eng, stereo, 192k |  |  |
| 11.4 | Outlaw | 1 | eng, stereo, 192k |  |  |
| 11.5 | Charge! | 1 | eng, stereo, 192k |  |  |
| 13.1 | KERA-HD | 3 | eng, stereo, 384k | spa, stereo, 192k | eng, stereo, 192k. **Descriptive**: AC-3 descriptor |
| 13.2 | KIDS | 3 | eng, stereo, 192k | spa, stereo, 192k | eng, stereo, 192k. **Descriptive**: AC-3 descriptor |
| 13.3 | Create | 3 | eng, stereo, 192k | spa, stereo, 192k | eng, stereo, 192k. **Descriptive**: AC-3 descriptor |
| 13.4 | World | 3 | eng, stereo, 192k | spa, stereo, 192k | eng, stereo, 192k. **Descriptive**: AC-3 descriptor |
| 21.1 | KTXA | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 21.2 | QVC | 1 | eng, stereo, 192k |  |  |
| 21.3 | KTXA.3 | 1 | eng, stereo, 192k |  |  |
| 21.4 | Dabl | 1 | eng, stereo, 192k |  |  |
| 21.5 | HSN | 1 | eng, stereo, 192k |  |  |
| 23.1 | KUVN-DT | 2 | spa, 5.1, 256k | mul, stereo, 128k |  |
| 23.2 | Bounce | 1 | eng, stereo, 128k |  |  |
| 23.3 | Mystery | 1 | eng, stereo, 128k |  |  |
| 23.4 | MVSGLD | 1 | eng, stereo, 128k |  |  |
| 23.5 | ShopLC | 1 | eng, stereo, 128k |  |  |
| 23.6 | BT2 | 1 | eng, stereo, 128k |  |  |
| 27.1 | KDFI-DT | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 27.2 | Movies! | 1 | eng, stereo, 160k |  |  |
| 27.3 | BUZZR | 1 | eng, stereo, 160k |  |  |
| 27.4 | KDFI-D4 | 2 | eng, stereo, 192k | spa, stereo, 192k |  |
| 27.5 | HSN | 1 | eng, stereo, 160k |  |  |
| 27.6 | FOX WX | 1 | eng, stereo, 192k |  |  |
| 29.1 | KFAA-TV | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 29.2 | Hot97 | 2 | eng, stereo, 192k | spa, stereo, 192k |  |
| 29.4 | Shop LC | no signal | | | |
| 29.5 | CONFESS | no signal | | | |
| 29.6 | QVC2 | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 33.1 | KDAF-DT | 2 | eng, 5.1, 384k | spa, stereo, 192k. **Descriptive**: ISO 639 audio type, AC-3 frames, seen by ffmpeg |  |
| 33.2 | Antenna | 1 | eng, stereo, 192k |  |  |
| 33.3 | Grit | 1 | eng, stereo, 192k |  |  |
| 33.4 | Charge | 1 | eng, stereo, 192k |  |  |
| 33.5 | Rewind | 1 | eng, stereo, 192k |  |  |
| 39.1 | KXTX-DT | 2 | eng, 5.1, 384k | spa, stereo, 192k |  |
| 39.2 | Exitos | 1 | eng, stereo, 192k |  |  |
| 47.1 | Estrela | 1 | eng, stereo, 192k |  |  |
| 47.2 | COMET | 1 | eng, stereo, 192k |  |  |
| 47.3 | CHARGE | 1 | eng, stereo, 192k |  |  |
| 47.4 | NEST | 1 | eng, stereo, 192k |  |  |
| 47.5 | ROAR | 1 | eng, stereo, 192k |  |  |
| 47.6 | SBN | 1 | eng, stereo, 192k |  |  |
| 49.1 | KSTR-DT | 2 | spa, 5.1, 256k | mul, stereo, 128k |  |
| 49.3 | CourtTV | 1 | eng, stereo, 128k |  |  |
| 51.1 | KPTD-LD | 1 | eng, stereo, 128k |  |  |
| 55.1 | WEST | 1 | eng, stereo, 192k |  |  |
| 55.2 | MeTV | 1 | eng, stereo, 192k |  |  |
| 55.3 | TOONS | 1 | eng, stereo, 192k |  |  |
| 55.4 | MeTV+ | 1 | eng, stereo, 192k |  |  |
| 55.5 | STORY | 1 | eng, stereo, 192k |  |  |
| 55.6 | CATCHY | 1 | eng, stereo, 192k |  |  |
| 55.12 | EMLW | no signal | | | |
| 58.1 | TBN HD | no signal | | | |
| 58.2 | TVDEALS | no signal | | | |
| 58.3 | Inspire | no signal | | | |
| 58.4 | ONTV4U | no signal | | | |
| 58.5 | POSITIV | no signal | | | |
| 68.1 | ION | no signal | | | |
| 68.2 | IONPlus | no signal | | | |
| 68.3 | Laff | no signal | | | |
| 68.4 | DEFY | no signal | | | |
| 68.5 | BUSTED | no signal | | | |
| 68.6 | GameSho | no signal | | | |
| 68.7 | QVC365 | no signal | | | |
| 68.8 | HSN | no signal | | | |

By count: 43 channels with one track, 16 with two, 4 with three.

The first track is tagged `eng` on 61 channels and `spa` on two (23.1 and 49.1). The second and third tracks are tagged `spa` 17 times, `eng` five times and `mul` twice.

**Where "descriptive" is marked.** A station can mark a track as audio description in three places, and they do not agree:

| Where | Channels | Does ffmpeg read it? |
| --- | --- | --- |
| The ISO 639 language descriptor in the PMT, audio type 3 | 33.1, track 2 | Yes. ffprobe reports the dispositions `visual_impaired` and `descriptions`. |
| The AC-3 descriptor in the PMT, `bsmod` 2 | 8.8 track 2, and track 3 of 13.1 to 13.4 | No. ffprobe shows these as plain tracks. |
| The AC-3 frames themselves, `bsmod` 2 | 33.1, track 2 | No. ffprobe 8.0.1 printed no audio service type for it. |

So ffmpeg alone finds one descriptive track of six. Finding the other five means reading the AC-3 descriptor (tag `0x81`) from the PMT, which is about 40 lines; `ac3_descriptor` in `probe.py` does it.

**Tags that will make an odd menu:**

- 2.1 has two tracks tagged `eng` with nothing to tell them apart except 5.1 against stereo. The menu needs a rule for a repeated label.
- 23.1 and 49.1 have a second track tagged `mul` (multiple languages).
- 21.1's second track is `spa` in the ISO 639 descriptor and `eng` in the AC-3 descriptor. ffmpeg reports `spa`.
- 8.8's second track is tagged `spa` and marked descriptive.
- 2.2 (KDTN-ES), 39.1 (KXTX) and 39.2 (Exitos) look like Spanish language stations, and their first track is tagged `eng`. Nobody listened to check.

**What was in the tracks.** Measured on two captures, because the tags say nothing about content:

- 13.1, 90 seconds: all three tracks carried nearly the same sound. Subtracting track 2 or track 3 from track 1 left a residue 14 dB below the programme.
- 33.1, 40 seconds: the second track ("Spanish", marked descriptive) was digital silence, a constant -91 dB.

A second track is a slot the station keeps open. What is in it changes with the programme, and it can be a copy of the main sound or nothing. A friend who picks "Spanish" may hear English or silence, and nothing in the stream says so in advance.

**Channels that could not be read.** By broadcast frequency:

| Frequency | Channels | Result |
| --- | --- | --- |
| 183 MHz | 8.1 to 8.5 | 8.2 to 8.5 no signal twice. 8.1 not tried; #1 found it dead. |
| 515 MHz | 58.1 to 58.5 | No signal twice. |
| 539 MHz | 68.1 to 68.8 | No signal twice. |
| 569 MHz | 8.9, 29.4, 29.5 | `807 No Video Data` twice, while 8.8, 29.1, 29.2 and 29.6 on the same frequency played. |
| 575 MHz | 55.12 | `807` twice, while 55.1 to 55.6 on the same frequency played. |
| 527 MHz | 47.1 to 47.6 | No signal at first, played half an hour later. |

Two things in that table are not about audio. A quarter of the lineup was unavailable that night. And four lineup channels answered 807 on a frequency with a good signal, which is the "real frequency, wrong program" case that `device.md` says the server never meets: it does meet it, by channel number, on 8.9, 29.4, 29.5 and 55.12. The device's reply is the same, so nothing in the error mapping changes.

A probe that waits less than the device's own 10 seconds sees nothing at all for these channels. The first pass waited 5 seconds, so they were run again with 13. `probe.py` now waits for the device's answer before it starts counting.

### Packaging a channel with alternate audio

13.1 was used, because it has three tracks and one is marked descriptive. `spikes/audio/package.sh` runs it, live from the device or from a capture.

These options produce playlists that hls.js and WebKit's own player both accept. The video part is the command ticket 2 found to carry captions (`docs/findings/captions.md`), unchanged. The audio part is what this ticket adds.

```
ffmpeg -fflags +genpts+discardcorrupt -i pipe:0 \
  -map 0:v:0 -map 0:a:0 -map 0:a:1 -map 0:a:2 \
  -vf "bwdif=mode=send_frame:parity=auto:deint=interlaced" -pix_fmt yuv420p \
  -c:v libx264 -a53cc 1 -preset veryfast -profile:v high \
  -crf 21 -maxrate 8M -bufsize 12M -sc_threshold 0 \
  -force_key_frames "expr:gte(t,n_forced*2)" \
  -c:a aac -ac 2 -ar 48000 -b:a 160k \
  -f hls -hls_time 2 -hls_list_size 10 \
  -hls_flags delete_segments+independent_segments+program_date_time+temp_file \
  -hls_segment_type mpegts -hls_segment_filename "<dir>/%v/seg_%05d.ts" \
  -master_pl_name master-ffmpeg.m3u8 \
  -var_stream_map "v:0,agroup:aud a:0,agroup:aud,language:eng,default:yes a:1,agroup:aud,language:spa a:2,agroup:aud,language:eng" \
  "<dir>/%v/index.m3u8"
```

The parts that are about audio:

- `-map 0:a:N` once per broadcast track, and one `a:N,agroup:aud` entry per track in `-var_stream_map`. The video entry carries the same `agroup` and no audio. That gives a video only playlist in folder `0` and an audio only playlist in folders `1`, `2`, `3`. `%v` in the two paths is what makes the folders.
- `-c:a aac -ac 2 -ar 48000 -b:a 160k` applies to every track. A 5.1 track is mixed down to stereo.
- MPEG-TS segments, as ticket 2 used, and fMP4 segments both work. For fMP4 use `-hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4` and name segments `.m4s`.
- Video and audio segments do not have to line up, and do not: video segments are 2.002 seconds, audio 2.005. Both players coped.

What does not work:

- **A track the channel does not have.** `-map 0:a:2` on a two track channel stops ffmpeg with "Stream map matches no streams". With `-map 0:a:2?` the map is skipped, and then `-var_stream_map` fails with "Unable to map stream at a:2". The command has to be built from the channel's real track list.
- **`name:` in `-var_stream_map`.** In ffmpeg 8.0.1 it renames the rendition's folder (`%v`) and nothing else. The playlist still says `NAME="audio_1"`.
- **All tracks in one playlist**, with no `-var_stream_map`. ffmpeg writes them into the same segments and the master playlist lists no audio renditions, so there is nothing to switch.

**The master playlist.** ffmpeg writes this:

```
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="audio_1",DEFAULT=YES,LANGUAGE="eng",CHANNELS="2",URI="1/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="audio_2",DEFAULT=NO,LANGUAGE="spa",CHANNELS="2",URI="2/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="audio_3",DEFAULT=NO,LANGUAGE="eng",CHANNELS="2",URI="3/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=8976000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="group_aud"
0/index.m3u8
```

The language survives. The label does not, and there is no descriptive mark. The spike wrote its own master playlist beside it, pointing at the same folders, and both players read all of it:

```
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="1/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Spanish",LANGUAGE="es",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="2/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Descriptive audio",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,CHARACTERISTICS="public.accessibility.describes-video",CHANNELS="2",URI="3/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=8976000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"
0/index.m3u8
```

It does not change while the channel runs, so the server can write it once when it starts ffmpeg. `NAME` has to be unique within the group.

The `EXT-X-STREAM-INF` line is the one thing that is not the same for every channel. `BANDWIDTH`, `RESOLUTION` and `CODECS` depend on the channel and the encoder settings: a 720p60 channel or a standard definition one does not encode to the same size or H.264 level as 13.1. ffmpeg's master playlist has the right values for the run, so the spike copies that line from it and changes only the group name. The server can do the same, or work the values out from its own settings.

**Knowing the tracks before ffmpeg starts.** In both captures the PMT was complete inside the first 50 KB of the stream, under 50 ms at broadcast bit rates. ffprobe on the first 1 MB listed the tracks, languages and the one disposition in 0.09 seconds. The spike's own probe held the tuner for 3 seconds first, which is far more than needed.

Not tested: a channel whose track list changes while it is being watched. ffmpeg fixes its outputs at the start, so a track that appears later would not be offered and one that disappears would leave a rendition with no new segments.

### Switching tracks in hls.js on desktop

`spikes/audio/index.html` plays the stream and `spikes/audio/drive.mjs` drives it. So that a test can tell which track is heard, `package.sh` can mix a different tone into each (440, 880 and 1320 Hz), and the page listens for them. Each run switched four times: to track 2, to track 3, back to track 1, to track 3.

What hls.js reports for each track, from the labelled master playlist:

| `name` | `lang` | `characteristics` | `default` |
| --- | --- | --- | --- |
| English | en | none | true |
| Spanish | es | none | false |
| Descriptive audio | en | `public.accessibility.describes-video` | false |

So the menu can say "English", "Spanish" and "Descriptive audio" straight from `hls.audioTracks`. From ffmpeg's own master playlist the same fields read `audio_1` / `eng`, `audio_2` / `spa`, `audio_3` / `eng`, with no characteristics.

Switch with `hls.nextAudioTrack = index`, not `hls.audioTrack = index`. `audioTrack` empties all the sound already buffered, under the picture too, and Playwright's Linux WebKit then never moves the picture on ([#238](https://github.com/rmsy/discord-tv/issues/238)). `nextAudioTrack` keeps the sound that is playing and replaces it from a quarter second ahead (`nextAudioTrackBufferFlushForwardOffset`, 0.25 s). With it, `AUDIO_TRACK_SWITCHED` waits until the fragment playing is of the new track.

The spike switched with `hls.audioTrack`, so the hls.js timings here and in the table below are from that path; none was measured again with `nextAudioTrack`. On it `AUDIO_TRACK_SWITCHING` fired at once and `AUDIO_TRACK_SWITCHED` within 10 ms, which is before the new sound is heard, and hls.js asked the server for the new rendition within 5 ms of the request every time. The WebKit run in the table did not stop the picture; the stall in #238 showed only in the end to end tests.

| Run | Segments | New track heard after | Picture stopped? | Behind live, before and after four switches | Caption counter, before and after |
| --- | --- | --- | --- | --- | --- |
| Chrome, hls.js, from a capture | MPEG-TS | 0.27 to 0.32 s | No | 6.23 s, 6.24 s | 4, 17 |
| Chrome, hls.js, from a capture | fMP4 | 0.27 to 0.32 s | No | 5.32 s, 5.31 s | 4, 17 |
| Chrome, hls.js, live from the device | MPEG-TS | 0.27 to 0.32 s | No | 6.23 s, 6.25 s | 5, 16 |
| WebKit, hls.js, from a capture | MPEG-TS | not measured | No | 6.31 s, 6.32 s | 10, 23 |

"Heard after" is from the tone meter, read every 50 ms over a 43 ms window, so it is good to about a tenth of a second.

"Not measured" is because the tone meter hears nothing in Playwright's WebKit. There the switch was confirmed from the test server's log: after each request the player fetched the new rendition's folder, within 8 ms, and stopped fetching the old one.

"Caption counter" rises each time the captions on screen change. It shows captions were still arriving; it is not a count of cues.

"Picture stopped" was read from the video element: its ready state never fell below 4 and its clock advanced by the same amount as the wall clock, to within 0.01 seconds, across every switch.

### Captions and the position behind live

Neither is disturbed in hls.js. See the last two columns above: the position moved by 0.02 seconds or less over four switches, and captions kept arriving through every switch.

Captions here were the broadcast's CEA-608 captions, carried into the H.264 by x264 (`-a53cc 1`) the way ticket 2 found, and read by hls.js as a captions track labelled "English". This only shows that changing audio leaves them alone.

### iPhone Safari

**Not tested on an iPhone.** None was to hand at four in the morning, and the iPhone simulator asked for Isaac's permission and got no answer. This is left for #42, which already has an iPhone step that includes an audio track change.

The nearest thing was tested: WebKit on the Mac playing the same stream with the system's own HLS player and no hls.js, which is how an iPhone that cannot run hls.js plays it.

- `video.audioTracks` lists three tracks: label "English", "Spanish", "Descriptive audio"; language `en`, `es`, `en`; kind `main`, `main`, `description`. The `CHARACTERISTICS` attribute becomes the `description` kind.
- Setting `enabled` on a track switches it. The server log shows the player ask for the new rendition 30 to 50 ms after the request and stop fetching the old one, every time.
- Each switch is a short hiccup. `waiting` and then `playing` fire about 10 ms apart, the ready state dips below 4 on most switches, and playback ends up 0.03 to 0.09 seconds further behind each time. Over four switches that was 6.95 seconds behind to 7.28 with MPEG-TS segments and 7.31 to 7.56 with fMP4.
- Captions kept arriving: the caption counter went from 2 to 14 in both runs.
- fMP4 and MPEG-TS segments behaved the same.

To try it on a phone, with the dev Mac and the phone on the home Wi-Fi:

```
OUT=/tmp/hls-audio DESCRIPTIVE=2 spikes/audio/package.sh 13.1 &
node spikes/audio/serve.mjs /tmp/hls-audio
```

Then open `http://<the dev Mac's name>.local:8765/?native=1` on the phone and tap the track buttons. Without `?native=1` the page uses hls.js where the phone supports it. The page shows the track list, the selected track and the position, and `http://<the dev Mac's name>.local:8765/log` shows which folders the phone fetched. `package.sh` stops by itself after 10 minutes and frees the tuner.

## Other things seen

**VideoToolbox with captions does not play in Chrome.** The first runs here used `-c:v h264_videotoolbox`, whose `-a53cc 1` is on by default. ffmpeg 8.0.1 logged "Unexpected end of SEI NAL Unit parsing type", Chrome refused the first key frame ("PIPELINE_ERROR_DECODE: Failed to send video packet for decoding") with fMP4 segments, and hls.js found "no media" in MPEG-TS segments. WebKit's own player played the same output. With `-a53cc 0` it played in Chrome with no captions. Ticket 2 found the same thing and ran it down: see `docs/findings/captions.md` and #55. Everything measured above used x264.

**A segment can vanish between the check and the read.** The test server first crashed when a player asked for a segment ffmpeg had just deleted. Whatever serves the HLS folder has to treat a failed read as a 404, not as an error.

## Later tickets these findings change

**#14 ffmpeg arguments**

- The function needs the channel's audio tracks as an input: how many, and each one's language and whether it is descriptive. It cannot be a function of the channel and the configuration alone.
- One `-map 0:a:N` and one `a:N,agroup:aud` entry per track, as above. Never an optional map.
- Do not rely on ffmpeg's master playlist for labels. Either leave `-master_pl_name` out and let the server write the master playlist, or keep it only as a fallback.
- `-ac 2` for every track.
- fMP4 and MPEG-TS both work for audio, so the segment type is free to follow what captions need.

**#17 Transcode supervisor**

- It must learn the track list from the first bytes of the stream before it starts ffmpeg. The PMT is in the first 50 KB. Either parse it, or run ffprobe on the first megabyte (0.09 seconds).
- ffprobe alone finds one descriptive track of six. The AC-3 descriptor's `bsmod` in the PMT finds the others.
- It writes the master playlist: one `EXT-X-MEDIA` line per track with `NAME`, `LANGUAGE` as `en` or `es`, and `CHARACTERISTICS="public.accessibility.describes-video"` on a descriptive track. Its `EXT-X-STREAM-INF` values must match the channel's real encode.
- `NAME` follows D30 in `docs/requirements.md`, decided on December 8, 2026 after this check (#67). On the air here its rules meet 2.1 (two English tracks), 23.1 and 49.1 (a track tagged `mul`), 8.8 and 33.1 (descriptive and Spanish) and 13.1 to 13.4 (descriptive and English).
- The language comes from the ISO 639 descriptor, which is what ffmpeg reports. On 21.1 the AC-3 descriptor names a different one.
- The server needs no language table of its own: Node's `Intl.DisplayNames` turns `spa`, `fra`, `vie` and the rest into "Spanish", "French", "Vietnamese". It also names `mul` ("Multiple languages") and `zxx`, so those two, `und` and any code it cannot name have to be treated as no language first. D30 does not speak of a code Node cannot name; treating it as no language is this ticket's reading.
- For an "Audio" track, leave `LANGUAGE` out so the player reports none. Not tested here: neither capture had such a track, and the spike writes `und`.
- "Enough segments exist" has to hold for the video folder and every audio folder.

**#22 Captions and audio menu**

- The labels arrive ready made. It needs no language table of its own if the server writes `NAME`.
- It shows each label as it arrives. The server applies D30 when it writes `NAME`.
- Its tests should cover what D30 can produce: "English" and "English 2", "Audio", and "Descriptive audio (Spanish)". The shared fixtures do not have these yet (#84).

**#27 Video engine**

- List from `hls.audioTracks` (`name`, `lang`, `characteristics`) and switch with `hls.nextAudioTrack = index`. Not `hls.audioTrack`: it empties all the sound buffered, under the picture too, and Linux WebKit's picture then freezes ([#238](https://github.com/rmsy/discord-tv/issues/238)).
- Treat `AUDIO_TRACK_SWITCHED` as "accepted", not "heard". The sound followed about 0.3 seconds later, measured with `hls.audioTrack`. With `nextAudioTrack` the new sound starts at least a quarter second ahead of the picture, and `AUDIO_TRACK_SWITCHED` waits until it plays.
- Nothing has to be done for captions or the live position after a switch.
- If it ever plays without hls.js, the same list is `video.audioTracks` (`label`, `language`, `kind`) and each switch costs up to 0.09 seconds of position.

**#6 Contract**

- If the server writes the labelled master playlist, the audio track list travels inside the stream and the channel and watch replies need no audio fields. The audio fixtures ("several tracks", "one audio track") are then what `hls.audioTracks` gives the screen: `name`, `lang` and whether it is descriptive.

**#7 Fake device and sample streams**

- The two track sample should tag its tracks `eng` and `spa`. A third sample track, or a variant, marked descriptive both ways (ISO 639 audio type 3, and an AC-3 descriptor with `bsmod` 2) would let #14 and #17 test what the real channels do.

**#30 Routes: watch and HLS**

- A segment deleted between the check and the read is a 404.

**#42 Rehearsal**

- Its iPhone step is now the only test of an audio track change on a phone. The commands above serve a page for it.

**#2 Check: captions**

- Nothing to change. Its command works with the audio options added, and its VideoToolbox finding was seen here too.
