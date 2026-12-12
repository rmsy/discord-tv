# Findings: detecting ad breaks on real channels

Ticket 384. Whether the home server could tell when an ad break starts and ends, well enough to mute it by itself. Recorded and measured on December 11, 2026, on the Mac Isaac works on (an M2 Max), from the HDHomeRun on the home network. It follows the research doc [Auto-muting commercials on live TV](https://claude.ai/artifact/6RnU1h7D8hY7kNKCKNSrVe).

Used: the HDHomeRun FLEX 4K, ffmpeg 9.1, TSDuck 3.45, Comskip built from source, and Python 3.15 with numpy, on macOS 27.2.

No recording, frame or sound from a broadcast is in the repo. The recordings, the frames the detector saw, Comskip's output, the contact sheets, the copy of the guide and the hand-checked break times were kept outside it, in `~/discord-tv-captures` on that Mac. The code is in `spikes/ad-detection/`; its README says what each script does.

## The short version

- **No-go for turning muting on as it stands. Go for one more round**, with the trust rule changed (below) and checked on fresh recordings, before any product work.
- **No channel sends ad cues.** None of the six channels carries SCTE-35 or any other splice message. Detection has to come from the picture and the sound.
- **Logo plus black frame or silence works where a channel shows a steady logo.** On held-out data the detector muted 54% of ad time (3,118 of 5,778 s) across six channels: 89% on 4.3, 84% on 5.1, 66% on 4.1, 44% on 23.4, and none on 8.8 or 11.1.
- **False mutes, held out: four, 303 s in all, the longest 299 s.** Three were the show's first 0.2 to 3.1 s after a break. The fourth muted five minutes of a film on 23.4: the recording began 80 s before a three-minute ad break, the detector learned a steady corner element of the ads as the logo, and when the film came back without it, the mute ran to its five-minute limit.
- **Keeping a channel's logo between tunes cuts the wait but can cause the same long mute.** From a cold start the detector needs about 3.5 minutes (median 210 s) before it can mute. Starting from the logo learned earlier, it can mute at once and catches about twice as much ad time in the first 10 minutes, but a stored logo that the programme now on does not show led to mutes of 3 to 5 minutes on 4.3 and 11.1.
- **The rule to change:** today a break may start if the logo was seen at any moment in the 3 s before it went. It should need the logo to have been there for most of the minute before. On 23.4 the ads' element had been gone for the 25 s before the film came back, so that rule would not have muted there. It would not have stopped the stored-logo mutes: there the stored logo was on screen for 85 to 95% of the minute before, in the breaks the recordings began in. Those came from the stored logo arriving already trusted, so a stored logo should keep only what it looks like, and earn trust again in each stream through the same checks as a new one. Both are untested: trying them on these recordings would be tuning on the held-out data.
- **Where it cannot work:** programmes with no station logo (Jeopardy! and Wheel of Fortune on 11.1), newscasts whose logo sits inside a moving ticker (WFAA on 8.8), and CBS's squeeze-back, which runs ads in a box inside a CBS News frame that keeps the logo.
- **Timing is good enough.** 16 of the 17 breaks it muted and 14 of the 15 it unmuted were decided within 6 s of the true edge, so a page playing 8 s behind could act from the first frame. Mutes typically came 3 s after the edge and unmutes 2 s.
- **Programme changes need the guide.** A new programme often brings a different logo. With the guide's start times, the detector starts no break within 3 minutes of a change and ends any mute at the change. Without them, a change looks like a five-minute break.
- **Cheap.** The detector itself uses under 1% of one core. Decoding the stream for it costs about 0.15 of a core for 720p and SD channels and about 0.8 for 1080i on the dev Mac. The dev Mac is not the server Mac.
- **Repeated ads are common enough to matter.** 22% of ad time had already aired earlier the same day, often on another channel, and 38% aired more than once within these recordings. Fingerprinting them could help most where the logo cannot, which the next round should measure.
- **Comskip, which sees the whole recording, cut more ad time but is not live.** It found 55 of 72 breaks and cut 70% of ad time, and also 41 s of show.

## How it was measured

**Recordings.** Each is the raw transport stream from `/auto/v<channel>`, as the server receives it, recorded by `record.sh`, one tuner per channel. All times are Central.

| Recording | Channels | Hours | What was on |
| --- | --- | --- | --- |
| Morning | 11.1, 4.3, 23.4 | 10:00 to 10:38 | The Price Is Right; The A-Team; Mile 22 (film) |
| Afternoon | 4.1, 5.1, 8.8 | 15:11 to 17:11 | Judge Judy, then FOX 4 news; NBC 5 news; Entertainment Tonight, Inside Edition, then WFAA news |
| Evening | 11.1, 4.3, 23.4 | 17:14 to 18:39 | CBS News Texas, CBS Evening News, Jeopardy!, Wheel of Fortune; two episodes of CSI on H&I; two films |

These are daytime and early evening hours, not prime time: the recordings had to fit the day, and the afternoon news hours were the most ad-heavy to be had. 11.1's evening recording stands in for an afternoon one. 4.3 (H&I, an SD MPEG-2 network subchannel) and 23.4 (an H.264 channel) are the two extra channels.

**Tuning and testing apart.** The rules and thresholds were set on the first hour of the four main channels (the first hours of 4.1, 5.1 and 8.8 in the afternoon and of 11.1 in the evening). The morning recordings, a practice stretch of 8.8 and short pilot clips were used while building the detector and are not reported as results. The rules were then frozen and run once on the held-out data: the rest of the four main recordings, and the whole evening recordings of 4.3 and 23.4.

**True break times.** Comskip proposed breaks, contact sheets showed a picture every 10 s, and every edge was then placed by eye on every frame (5 a second) around it, and snapped to the black frame there when there was one. Comskip's misses were found on the sheets. A break counts from its first ad, promo or station ident to the first frame of the show. The calls that were not obvious:

- **Programme:** show bumpers and production company logos; paid segments inside a programme; a station's own segments and cards inside its newscast (a toy drive, a holiday appeal, a sponsored family segment).
- **Break:** a channel's promos and idents inside a break; a station ident or sponsor billboard that leads straight into ads; CBS's squeeze-back; H&I's promos that fill the screen while a show's credits run in a small box; the card between films ("You're watching ... Up next ...").

**Two labels were corrected after the held-out run**, each because a false mute there led to the stretch being looked at again:

- On 5.1 at 4:52 PM, the 17 s after a black frame turned out to be an NBC 5 image promo, not news, so the break now starts at that black frame.
- On 4.3 at the end of the first CSI episode, 20 s of H&I promos ran full screen with the credits in a small box. By the rule above that is break, so the break now runs to the production logos.

Before the corrections, 5.1 had a 17 s false mute there and 4.3 a 23 s one.

**Scoring.** The page plays about 8 s behind the server. A decision made at most 6 s after the true edge counts as taking effect from the edge, which leaves 2 s to deliver it; a later one takes effect from 6 s before it was made. A late unmute keeps the show muted, so it counts as a false mute. The 0.5 s either side of a true edge, known only to a frame or two, counts neither way.

**A flaw found after the results.** `frames.py` starts the audio's clock at the first audio packet and the picture's at the first picture, and in these recordings the audio starts 0.2 to 0.9 s earlier. So every silence the detector saw is dated that much late against the picture, while black frames are on time. Silences only decide a break where there is no black frame, and the cue window runs from 2 s before to 1 s after, so the effect is small, but the next round should put both on one clock before measuring.

## Answers

### Ad cue messages (SCTE-35)

None. TSDuck scanned every recording on all six channels: `tsanalyze` for the stream types, `tsp -P tables --tid 0x02` for each programme map, and `tsp -P splicemonitor` for splice messages. No channel declares an SCTE-35 stream (type 0x86) and no splice message arrives. The streams hold MPEG-2 video (H.264 on 23.4), AC-3 audio and the usual tables.

### Logos and what else is on screen, per channel

| Channel | Steady logo in shows | Gone in ads | Also seen |
| --- | --- | --- | --- |
| 4.1 FOX 4 | Yes | Yes | The news brings a different logo from Judge Judy. |
| 5.1 NBC 5 | Yes | Yes | Station image promos inside breaks, without the logo. |
| 8.8 WFAA | Partly in Entertainment Tonight and Inside Edition; no in the news | Yes | The news logo sits inside a moving ticker, so it is never steady. A logo was known only 41% of the time. |
| 11.1 CBS 11 | Faint, in local news and The Price Is Right; none in Jeopardy! or Wheel of Fortune | Mostly | CBS Evening News's squeeze-back keeps the CBS frame and logo through the ads. |
| 4.3 H&I | Yes, bottom right | Yes | H&I promos keep the logo; promos run full screen over a show's closing credits. |
| 23.4 | Yes, but see-through | Yes | A card between films. Dark film scenes hide the logo. |

On every channel some ads keep a steady element of their own in a corner, such as a lawyer's phone number bar. That is what the detector took for the logo on 23.4.

### Held-out results

False mutes first. "Caught" is the share of ad time muted. Lags are how long after the true edge each decision was made.

| Recording | False mutes | Seconds | Longest | Ad time | Caught | Mute lags | Unmute lags |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 4.1, second hour | 0 | 0 | 0 | 1,073 s | 66% | 2.8 to 2.9 s | 2.2 to 3.1 s |
| 5.1, second hour | 1 | 0.2 | 0.2 | 987 s | 84% | 2.9 to 4.8 s | 0.7 to 6.8 s |
| 8.8, second hour | 0 | 0 | 0 | 1,002 s | 0% | none | none |
| 11.1, after the first hour | 0 | 0 | 0 | 406 s | 0% | none | none |
| 4.3, all | 1 | 3.1 | 3.1 | 1,275 s | 89% | 3.1 to 3.7 s | 1.9 to 3.6 s |
| 23.4, all | 2 | 300.0 | 299.3 | 1,034 s | 44% | 3.0 to 33.0 s | 0 to 2.2 s |
| **All** | **4** | **303.3** | **299.3** | **5,778 s** | **54%** | median 3.1 s | median 2.2 s |

- 17 of the 34 held-out breaks were muted. 16 of the 17 mutes and 14 of the 15 unmutes came within 6 s. The late ones: 23.4's third break, muted 33 s in, and one unmute on 5.1 at 6.8 s. (The long false mute on 23.4 began 0.2 s before its first break ended, so the scoring script lists it as that break's mute, 183.5 s late; it is left out here.)
- The three short false mutes are the show's first seconds after a break, where the unmute came just past the edge.
- The misses: all of 8.8's news (logo in the ticker); 11.1's CBS Evening News (squeeze-back) and its game shows (no logo); 4.3's first break, before any logo was learned; 23.4's first break (the long false mute began only as it ended) and three more of its six, one of them the card between films, which fell within 3 minutes of the programme change; and two breaks on 4.1 and one on 5.1, not looked into.
- On the tuning hours, for comparison: on 4.1, 5.1 and 8.8, 3 false mutes, 8.9 s in all, the longest 6.2 s, all at the edge of a break, and 45.5% of 3,368 ad seconds caught; on 11.1's first hour, no false mutes and 16% caught.

### Ad time caught with no false mutes

None of the rules tried gave zero false mutes on the held-out data. With the frozen rules, the best trade-off measured is 54% of ad time, with:

- three false mutes of at most 3.1 s at the very end of a break, which would clip the first words of the show; and
- one five-minute false mute right after tuning, which is the problem to solve before anything ships.

Without the 23.4 recording, the held-out data had two false mutes, 3.3 s in all, and 56% caught. The changed trust rule targets the long mute; whether it costs ad time, and how much, needs fresh recordings.

### Every decision within 6 s

Nearly, once the logo is known. A mute is decided 3 s after the logo goes, with a black frame or silence from 2 s before to 1 s after it went, and dated from the black frame. An unmute is decided after 1 s of the logo, dated from the end of a black frame up to 8 s before. That puts both within 6 s except for the cases above: a dark scene hiding a see-through logo, and one slow return of 5.1's logo.

### Logo learn time, and keeping it between tunes

From a cold start the detector trusts no logo for 2 minutes, and its corner scores then need about another 1.5 minutes. Over each whole held-out recording, the first trusted logo came 210 to 493 s after the start.

Tuning in every 5 minutes through the afternoon recordings (60 tune-ins, the first 10 minutes after each scored):

| Start | Median time to a trusted logo | No logo within 10 min | False mutes | Ad time caught |
| --- | --- | --- | --- | --- |
| Cold | 210 s | 5 | 3, 16.0 s | 19% |
| From the logo learned until 5 min before | 0 s | 8 | 5, 23.6 s | 36% |

Starting each evening recording from what was learned in the morning:

- **23.4:** the stored logo removed the cold start's five-minute false mute and caught the whole first break.
- **4.3:** the stored logo, from The A-Team, did not match CSI. It muted as the first break ended and held the mute for five minutes.
- **11.1:** the logo from The Price Is Right was not on the evening news. It caught 43% of the first break's ad time against 17% cold, but held the mute 176 s past the break.

So keeping the logo helps, but only what it looks like. The detector carried its trust over too (`held` in `LEARNED`), which skips the 2-minute and 90 s checks a new logo must pass. The stored logo should earn trust again in each stream, and a break should need the logo there for most of the minute before.

### CPU

The live detector, run at real-time pace (`ffmpeg -re`) on 5 minutes of each channel by `cpu.sh`. Cores are (user + system) / wall time, for the detector and its ffmpeg together.

| Channel | Video | Cores | Memory |
| --- | --- | --- | --- |
| 4.1 | 720p MPEG-2 | 0.15 | 42 MB |
| 5.1 | 1080i MPEG-2 | 0.81 | 65 MB |
| 8.8 | 720p MPEG-2 | 0.15 | 42 MB |
| 11.1 | 1080i MPEG-2 | 0.73 | 67 MB |
| 4.3 | 480i MPEG-2 | 0.17 | 41 MB |
| 23.4 | H.264 | 0.17 | 52 MB |

The detector itself used 1.6 to 2.2 CPU seconds in each 300 s, under 1% of a core; the rest is ffmpeg decoding and deinterlacing. On the server the transcoder already decodes each channel, so feeding the detector from it would add only the small grey picture and the audio level, not a second decode. These numbers are from the dev Mac (an M2 Max), not the server Mac. The live run and the replay of the same frames gave identical decisions, though the live run hands the detector each audio level up to 0.2 s sooner than the replay does, so they can differ by a frame.

### Repeated ads

Over all nine recordings, 11,753 s of ad time were compared second by second on small thumbnails. A second counts as a repeat when at least 5 s from it match an airing in another break, on any channel. 22% of ad time had already aired earlier that day, and 38% aired more than once somewhere in the recordings. The three afternoon channels share many advertisers, so a lot of the repeats are the same ad on another station within the hour.

How many distinct ads that is cannot be said from this script: it joins back-to-back repeated ads in a break into one airing, so one of its "ads" can be several. The share of ad time does not depend on that grouping.

So a fingerprint of ads already seen, shared across channels, would recognise about a fifth of ad time, and it does not need a logo. Whether it would catch much of what the detector misses (8.8's news, 11.1's game shows) was not measured.

### Comskip, for comparison

Comskip reads the whole recording, so it cannot run live, but it is the usual offline tool.

| Recordings | Breaks found | Proposed where there was none | Edges within 6 s | Ad time cut | Show time cut |
| --- | --- | --- | --- | --- | --- |
| Morning | 5 of 8 | 0 | 8 of 16 | 39% | 0 s |
| Afternoon | 35 of 41 | 0 | 63 of 82 | 87% | 21.2 s |
| Evening | 15 of 23 | 1 | 21 of 46 | 52% | 20.2 s |
| **All** | **55 of 72** | **1** | **92 of 144** | **70%** | **41.4 s** |

It missed the same kinds of break as the detector: 8.8's news, 11.1's game shows and squeeze-back, and 23.4's films.

## Final rules and thresholds

One set for every channel, nothing per channel. They are `DEFAULTS` in `spikes/ad-detection/detect.py`.

**What it sees.** The picture in grey at 480x270, 5 times a second, and the four 68x120 corners of it; the audio level every 0.2 s; and black stretches of the full picture, from ffmpeg's `blackdetect`.

**Learning the logo.** In each corner it keeps a running average of the brightness gradient, with a 60 s half-life. Moving pictures average out; a logo, even a see-through one, leaves its outline. A pixel belongs to the logo where the average gradient is at least 3 and at least 0.8 of that pixel's average gradient size, leaving out any row or column more than 60% full (a picture edge). A corner needs at least 20 such pixels. A frame's score in a corner is how much of that outline it carries: about 1 with the logo, about 0 without.

**Trusting it.** Nothing is trusted in the first 120 s. A corner then holds the logo once its score, averaged with a 300 s half-life over at least 90 s, reaches 0.6, and keeps it until that average falls below 0.5. Learning pauses while a break is muted.

**A break starts** when the logo, clearly seen (score over 0.5) within the 3 s before, is gone (score under 0.3, averaged over 1 s) for 3 s, with a cue from 2 s before to 1 s after it went. A cue is a black frame, found either on the small grey picture (mean under 24 and spread under 10, on a 0 to 255 scale) or by `blackdetect` on the full-rate picture (`pix_th` 0.1, `pic_th` 0.98), or 0.4 s of silence (below -70 dB). The mute is dated from the black frame when there is one.

**A break ends** when the logo is back (score over 0.5) for 1 s, dated from the end of a black frame up to 8 s before.

**Limits.**

- No break starts within 3 minutes before or after a programme change in the guide, and a mute running at a change ends there. The 3 minutes after a change are a timer standing in for the same question as the trust rule (is the logo on screen now the programme's?), and they cost 23.4's card between films; the next round should try the trust rule in their place.
- A mute ends after 5 minutes whatever happens, and the logo is then forgotten and learned again.

**Tried and left out.** Learning a fresh logo during a break, so that a new programme's logo could end it: it adopted an ad's steady corner element and ended breaks early, and still did not catch new programmes' logos in time. It was switched off for every result here and has since been removed from `detect.py` (the first commit of the spike still has it). A limit shorter than 5 minutes: one held-out break on 23.4 ran the full 300 s.

## Recommendation

**No-go for now, and go for one more round.** Once it knows a channel's logo, the detector rarely mutes the show, and it catches over half the ad time on channels with a steady logo. But it muted five minutes of a film just after tuning, and the stored-logo shortcut did the same on two channels. By Isaac's ruling that outweighs the ad time caught.

The next round:

1. Change the trust rule: a break may start only if the logo was there for most of the minute before it went (instead of at any moment in the 3 s before), and a logo stored from an earlier tune keeps its look but earns trust again in each stream. Try the same rule in place of the 3 minutes after a programme change.
2. Put the audio and the picture on one clock, record fresh hours on the same six channels and at least one not seen yet, tuning in during an ad break on purpose, and score them as here. Also measure how much of the ad time the detector misses had aired before.
3. If there are no long false mutes, build it. If the catch falls far below half, the gaps left (no-logo programmes, tickers, squeeze-backs) need another kind of detector: a fingerprint of ads already seen first, since it is cheap and about a fifth of ad time had aired before.

### Is an ML model needed?

Not for what this detector does: logos, black frames and silence are simple and cheap to measure, and its failures are not from measuring them badly. A model would be needed only to reach the breaks this approach cannot see: programmes without a steady logo, the logo inside a ticker, and squeeze-backs. That means training an image (or image and sound) classifier on ads against shows. These recordings give about 3.3 hours of hand-checked ad time to start from, which is little, and it would cost far more CPU than this detector. Worth it only if the next round shows those gaps are most of what is left.

## Later tickets these findings change

No existing ticket changes: auto-muting has none yet. If the next round is a go, it needs these, in order:

1. **Check: the changed trust rule on fresh recordings.** The next round above. Blocks the rest.
2. **Home server: detect ad breaks on each watched channel.** Run the detector beside the transcoder, fed from the frames it already decodes, ported from the spike.
3. **Home server: programme start times for the detector.** It needs the guide's programme changes for the channel being watched.
4. **Home server: keep each channel's learned logo between tunes**: what it looks like, not whether it is trusted.
5. **Shared contract: tell the site when a break starts and ends**, in stream time. A change to `shared/`, so it needs Isaac's ruling, and it must be an optional addition that older sites ignore.
6. **Site: mute the break on the page**, timed by stream position, with the UX for turning it on (out of scope here).
