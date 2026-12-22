# Findings: a small trained ad break model

Ticket 440. Whether a small model trained on marked breaks catches more ad time than ticket 384's logo detector without muting the show. Recorded on December 21, 2026 and measured that night, on the server Mac (an M3 Pro with 36 GB of memory), from the HDHomeRun on the home network. Isaac allowed the server Mac for this work only; nothing here touched the live app, and nothing ran on the Mac he works on. It follows the options doc [Ad detection model: architecture and tech stack options](https://claude.ai/artifact/46U6PN3dXtTGJYhs8pV7YW) and [the first check](ad-detection.md).

Used: the HDHomeRun FLEX 4K, ffmpeg 9.1, and Python 3.12 with torch 2.16, open_clip_torch 4.3 and panns-inference 0.1.1, on macOS 27.2.

No recording, frame, sound, feature file or break time from a broadcast is in the repo. They are in `~/Developer/discord-tv-ad-model` on the server Mac. The code is in `spikes/ad-model/`; its README says what each script does.

## The short version

- **No-go for turning muting on. Go for one more round with more recordings**, spread over several days, before any product work.
- **The model as the options doc drew it does not work on one evening of recordings.** A small model reading the rows of a frozen picture encoder and a frozen sound encoder was right on every second of the recordings it learned from and on 75% of the seconds of a channel it had not seen, where calling everything "programme" scores 71%. It had learned what its few programmes look like and took an unfamiliar one for ads: it muted over a tenth of the programme, and no mute rule was strict enough to stop it.
- **Telling it only how much each second resembles the minutes before it works far better.** A programme keeps returning to its own places, faces and voices; a break is a run of short films that match neither the programme nor each other. Those numbers cannot identify a programme. A model given them, and the cheap cues, is right on 93% of the seconds of a channel it never saw.
- **Best result, each channel scored by models and rules that never saw it:** 70% of ad time muted, with 18 wrong mutes in 8.6 hours, 334 s in all, the longest 79 s. That is about two wrong mutes an hour. The strictest setting muted 43% of ad time with 8 wrong mutes, 83 s in all, the longest 24 s.
- **That beats ticket 384's detector on both counts**, on different recordings: it muted 54% of ad time with four wrong mutes, 303 s in all, the longest 299 s. And it works on 8.8 and 11.1, where the logo detector caught nothing.
- **It is not good enough for Isaac's rule that a wrong mute is worse than an ad heard.** No setting came near the budget the options doc suggests (no wrong mute over 5 s, under 10 s of programme muted per 10 hours).
- **What it still mutes by mistake** is whatever in a programme is unlike the rest of it: title sequences and sponsored inserts in the seconds after a break, the football broadcast's music opening, and the filmed sketches and the parody ad in Saturday Night Live.
- **It is slow to start.** It is sure only once a break has run 10 to 36 s, so a viewer hears the first ad or most of it. It ends a mute about 3 s after the break does, which the page's delay hides.
- **Cheap enough.** From the small copy of a channel, the two encoders cost about 9% of one processor core per channel on the server Mac, plus its graphics chip, which the live app's encoder also uses.
- **One evening is too little to say more.** Four channels, about ten programmes, one night. The scores were best when the model learned from all three other channels, and everything here was chosen and scored on the same eight recordings, with only the held-out channel kept apart.

## How it was measured

**Recordings.** `record.py` took each channel from `/auto/v<channel>` and shrank it to a 640x360 copy as it arrived, because the server Mac had 20 GB of disk free: about 0.2 GB per channel-hour. It recorded two channels at a time, always left a tuner free, and gave a tuner back within 5 s both times viewers needed one. All times are Central, December 21.

| Channel | Ran | Minutes | Breaks | Minutes of ads | What was on |
| --- | --- | --- | --- | --- | --- |
| 4.1 | 3:46 to 4:49 PM | 63 | 8 | 20 | Judge Judy, then FOX 4 news |
| 5.1 | 3:46 to 4:49 PM | 63 | 6 | 19 | NBC 5 news |
| 11.1 | 6:44 to 7:18 PM | 34 | 4 | 10 | Wheel of Fortune, then FBI |
| 8.8 | 6:44 to 8:29 PM | 105 | 14 | 32 | WFAA news, then Monday Night Football to half time |
| 11.1 | 7:28 to 8:26 PM | 58 | 5 | 17 | The rest of that FBI, then another episode |
| 4.1 | 8:29 to 10:09 PM | 100 | 10 | 26 | The Faithful, then FOX 4 news |
| 5.1 | 8:29 to 8:44 PM | 15 | 1 | 4 | A Saturday Night Live Christmas special |
| 5.1 | 8:49 to 10:09 PM | 80 | 6 | 22 | The same special, then NBC 5 news |

The two afternoon recordings were meant to run longer: the session that started them went idle and macOS then cut their way to the home network. The gap on 5.1 at 8:44 PM is a tuner given back to a viewer.

In all 8.6 hours with 54 breaks and 148 minutes of ads, 29% of the time.

**True break times.** Marked by eye from sheets with a picture every 10 s, then each edge placed on strips of pictures around it and snapped to the black frame there when there was one, by the rule ticket 384 used: a break runs from its first ad, promo or station ident to the first frame of the show. One stretch, an emergency alert test on 4.1, is marked "unsure" and counts neither way. Calls that were not obvious are in each truth file's notes: credits squeezed beside a promo are break; a station's own teases inside its newscast, Saturday Night Live's parody ads and a sponsor's logo over the game are programme.

One mark was corrected after the third round, when a wrong mute beside it led to the stretch being looked at again: the first break on 8.8 ends 2.7 s earlier than first marked. The rounds before the correction were not all run again; where they were, ad time muted moved by under half a point. The tables say which model each row is, and the three-row comparison of inputs is from before it.

**Features.** `features.py` turns a recording into rows: two pictures a second through MobileCLIP2-S2 (or S0), one row a second from PANNs CNN14 over the last 2 s of sound, and the cues ticket 384 used (black frames, sound level, brightness). Second 0 is the first picture and the sound is moved onto that clock, which fixes the flaw the first check found.

**The model.** A stack of causal convolutions that reads the last two to four minutes and gives each second a chance of being an ad, 3 s after the second has passed. Its inputs are chosen with `--use`: the encoder rows (`pic`, `snd`), the cues (`cue`), and `rel`, which is `dataset.resembles`: how much each second's picture and sound match the second 1 to 60 s before, the average of the last 5 to 60 s, and the closest matches in the last 1, 5 and 15 minutes.

**The rules.** `decide.py` turns the chance into mutes: a mute starts when the chance has stayed high for a few seconds and, with the gate, once a black frame has begun in the last 5 to 60 s; it ends when the chance has stayed low; it never runs past five minutes. Each edge moves to the black frame beside it.

**Held out.** There is no separate exam: eight recordings are too few to set one aside. Instead each channel was scored by a model trained only on the other three (`--by channel`). The rules have a few settings too, so they were chosen the same way: for each channel, the setting that caught the most ad time on the other three channels while muting at most a given number of seconds of programme an hour. Those are the "honest" numbers. Numbers marked "chosen on all" had their rules picked on the recordings they are scored on and flatter the model.

**Scoring.** `spikes/ad-detection/score.py`, as the first check: a decision made at most 6 s after the moment it applies from counts from that moment, a later one from 6 s before it was made, and a late unmute is a wrong mute.

## Answers

### Wrong mutes and ad time caught, on recordings the model never trained on

Each row is one training, channels held out, rules chosen without the scored channel. The allowance is what the rules were allowed to mute on the other channels; what they then muted on the new channel is in the row.

The best run: `rel` and the cues, five models averaged, reading the last four minutes.

| Programme muted per hour allowed | Wrong mutes | Programme muted | Longest | Ad time muted |
| --- | --- | --- | --- | --- |
| 5 s | 8 | 83 s | 24 s | 43% |
| 10 s | 10 | 144 s | 30 s | 45% |
| 30 s | 18 | 334 s | 79 s | 70% |
| 60 s | 47 | 773 s | 64 s | 82% |
| 120 s | 56 | 1,278 s | 140 s | 91% |

The allowance does not hold on a new channel: 30 s an hour allowed came out at 39 s an hour.

What each input does, at 30 s an hour allowed, one model each, before the corrected mark:

| Inputs | Seconds right on a new channel | Wrong mutes | Programme muted | Longest | Ad time muted |
| --- | --- | --- | --- | --- | --- |
| Encoder rows and cues | 75.4% | 53 | 1,340 s | 155 s | 71% |
| Encoder rows, cues and `rel` | 86.6% | 39 | 787 s | 139 s | 68% |
| `rel` and cues | 93.0% | 18 | 337 s | 76 s | 71% |

Adding the encoder rows back to `rel` makes it worse. Each of these models was right on 99.6 to 100% of the seconds it had learned from.

Before the black-frame gate and `rel`, the encoder rows with the strictest rules muted 3,796 s of programme in 106 wrong mutes, the longest five minutes, for 90% of ad time. The model was sure where it was wrong: it gave 15% of all programme seconds a chance of 0.999 or more of being an ad, and in one recording 61%.

Per channel, for the single `rel` model with the rules for 30 s an hour chosen on all recordings:

| Channel | Wrong mutes | Programme muted | Longest | Ad time muted | Breaks muted |
| --- | --- | --- | --- | --- | --- |
| 4.1 | 2 | 22 s | 17 s | 59% | 15 of 18 |
| 5.1 | 5 | 56 s | 29 s | 72% | 13 of 13 |
| 8.8 | 9 | 178 s | 61 s | 83% | 14 of 14 |
| 11.1 | 0 | 0 s | 0 s | 75% | 9 of 9 |
| All | 16 | 255 s | 61 s | 71% | 51 of 54 |

### 8.8 and 11.1, where the logo detector caught nothing

Both work: 83% and 75% of ad time in the table above. This model does not look for a logo, so a newscast's logo inside a ticker and programmes with no logo make no difference to it. 8.8 has the most wrong mutes of any channel, nearly all in the football broadcast. 11.1 is an hour and a half, nearly all of it two episodes of one drama, so its numbers rest on very little.

### What it mutes by mistake

The wrong mutes longer than 10 s in the best run, with the rules for 30 s an hour:

- **Just after a break:** a court show's titles; the football broadcast's sponsored kickoff title, a fly-through with a sponsor's logo over it, a crowd shot after sponsored city pictures, and a short film about the two teams; a filmed Saturday Night Live sketch.
- **Nowhere near a break:** the football broadcast's music opening (43 s), Saturday Night Live's parody ad for a real brand (38 s), and its black-and-white puppet film.
- **Running up to a break:** the end of a filmed sketch.

All of these are stretches that match nothing in the minutes before them, which is what the model has learned an ad is. Several are sponsored, and one is an ad in every way but being paid for. More recordings can teach it that titles and openings follow breaks; they are unlikely to teach it the parody.

Black frames are a good but not a perfect mark. 48 of the 54 breaks start at one and all but 5 of the 52 ends that were recorded are at one; the rest are hard cuts, a white flash, a quick dissolve and squeezed-back credits. 55 black frames fall inside programmes, 6 an hour, most of them in Saturday Night Live and the drama on 11.1.

### Which encoders, and what the picture, the sound and the cues each add

One `rel` model each, channels held out, at 30 s an hour allowed:

| Change | Seconds right on a new channel | Wrong mutes | Programme muted | Longest | Ad time muted |
| --- | --- | --- | --- | --- | --- |
| None: picture (MobileCLIP2-S2), sound (PANNs CNN14), cues | 93.0% | 15 | 273 s | 61 s | 71% |
| Picture only | 92.1% | 23 | 407 s | 74 s | 61% |
| Sound only | 83.8% | 21 | 446 s | 99 s | 33% |
| No cues | 92.4% | 14 | 267 s | 40 s | 42% |
| The smaller picture encoder (MobileCLIP2-S0) | 92.5% | 21 | 386 s | 82 s | 64% |

The picture carries most of it and the sound still helps. The cues barely change how many seconds are right, but the rules need the black frames. The smaller encoder is a little worse and about twice as fast. Five models averaged were no more accurate than one (93.3% against 93.0%); reading four minutes back instead of two helped only at the strictest settings. MobileCLIP2-B and SigLIP 2 were not run, and neither was a second sound encoder.

### Is every decision made within 6 s of the true edge?

No, for the start. With the rules for 30 s an hour, none of the single model's 51 mute decisions came within 6 s of the break's start. In the best run the middle one came 28 s after it, so a viewer hears about 23 s of ads first. With the rules for 60 s an hour the middle decision came 11 s after the start, about 5 s heard, at the price of more wrong mutes. The model has to see that a stretch matches nothing before it, which takes longer than seeing a logo go.

Mostly, for the end: the middle unmute came 3 s after the break's end, and 27 of the 40 that could be matched to an end came within 6 s. But in 24 breaks the sound came back before the break was over, in a quarter of those by 27 s or more, and in 19 the mute dropped out and returned.

### Does the score still rise with more hours of marked recordings?

Probably, but four channels cannot show it. A model that learned from one other channel was right on 91.1% of a new channel's seconds, from two 90.3%, from all three 93.0%; ad time muted at 30 s an hour went 47%, 59%, 71%, while the programme muted went 285 s, 466 s, 273 s. And the gap between what a model scores on its own recordings (over 99.6%) and on a new channel (93%) is the room that more programmes could close.

### Cost per watched channel on the server Mac

Measured by running `features.py` over a 63-minute recording, so from the small copy and in large batches, not live:

| | Share of one processor core | Peak memory |
| --- | --- | --- |
| MobileCLIP2-S2 on the graphics chip, CNN14 on the processor | 8.8% | 4.8 GB |
| Both on the processor | 40% | 4.7 GB |
| MobileCLIP2-S0 on the graphics chip, CNN14 on the processor | 8.9% | 4.2 GB |
| Decoding the small copy alone | 2.1% | 0.3 GB |

Most of the 9% is CNN14. The picture pass kept the graphics chip busy for about 3.6% of real time with S2 and 1.7% with S0. A live detector would decode the full-size broadcast, or take a small extra output from the ffmpeg that already runs, and would work in small batches; the memory is mostly the libraries and would be shared between channels in one process. None of that was measured. The small model and the `rel` numbers cost next to nothing beside the encoders.

Making the small copies while recording cost about 1.3 cores for 5.1 and 0.2 for 4.1.

## What this leaves open

- **Everything was tuned and scored on one evening.** Holding out the channel guards against the model memorising a programme, not against choices that suit this evening: the inputs, the gate and the rule settings were all picked looking at these eight recordings. The next round needs an exam recorded on other days and opened once.
- **Repeated ads were not used.** The first check found 38% of ad time aired more than once in its recordings. An ad seen before could be muted from its first seconds, which is exactly where this model is slow.
- **The logo detector was not combined with it.** Where a channel shows a steady logo, its going is a quick start signal, and this model could confirm or veto it.
- **Marking is by eye** and one mark in 108 was found wrong.

## Recommendation

**No-go for muting as it stands, and no product work yet.** Two wrong mutes an hour, some of them over half a minute, is not what Isaac asked for, and the ads' first 20 seconds would still be heard.

**Go for one more round on the server Mac**, because the change from 75% to 93% came from one idea in one night on one evening's recordings, the remaining mistakes are of a few kinds, and the cost is small:

1. Record several days: the four main channels and two others, in the daytime and in prime time, 30 hours or more, with each day's recordings kept whole so the exam can be whole days.
2. Mark them, starting from the model's own draft (`apply.py`), which is quicker than marking from nothing.
3. Train on the earlier days, choose everything on them, and open the last days once.
4. Add what is missing at the start of a break: a store of ads already seen, and a logo's going where a channel has one.

A go after that round would need, as tickets: a requirements doc for viewer-chosen ad muting (what the viewer sees, the Unmute control, what a wrong mute costs them); the detector as a process beside the home server, fed a small extra output from the running ffmpeg; a new event on `/events` carrying a break's start and end, which is a change to `shared/` and needs Isaac's ruling; the page muting and unmuting from those events; and a way to keep recording, marking and retraining as channels change.
