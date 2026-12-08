// Drive the test page in a real browser and report what switching audio does.
//
//   node spikes/audio/drive.mjs [chrome|webkit] [url]
//
// chrome is the installed Google Chrome (Playwright's own Chromium has no
// H.264 or AAC). webkit is Playwright's WebKit, which on a Mac plays HLS with
// the system's player, as Safari does.
//
// A switch is confirmed two ways. Where the page's tone meter can hear the
// stream (Chrome, after package.sh TONES=1), by the moment the new track's tone
// is heard. Everywhere, by the moment serve.mjs logs the first request for the
// new rendition's folder. Playwright's WebKit gives the meter nothing, so there
// the log is the only evidence. Throwaway code for ticket 3.
import { chromium, webkit } from "@playwright/test";

const which = process.argv[2] ?? "chrome";
const url = process.argv[3] ?? "http://localhost:8765/";
const logUrl = new URL("/log", url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser =
  which === "webkit"
    ? await webkit.launch()
    : await chromium.launch({
        channel: "chrome",
        args: ["--autoplay-policy=no-user-gesture-required"],
      });
const page = await browser.newPage();
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
await page.goto(url);

const snapshot = () =>
  page.evaluate(() => ({
    time: +document.getElementById("v").currentTime.toFixed(2),
    behindLive: window.spike.latency(),
    behindWall: window.spike.behindWall(),
    selected: window.spike.tracks().findIndex((t) => t.selected),
    tone: window.spike.tone(),
    cues: window.spike.cues,
    readyState: document.getElementById("v").readyState,
  }));

// Milliseconds from `since` to the first request for audio track `index`'s
// folder (track 0 is folder 1), or null if there is none yet.
async function fetchedAfter(index, since) {
  const log = await (await fetch(logUrl)).json();
  const hit = log.find((e) => e.t >= since && e.path.startsWith(`${index + 1}/`));
  return hit ? hit.t - since : null;
}

await page.evaluate(async () => {
  const v = document.getElementById("v");
  window.spike.startTone();
  await v.play().catch((e) => console.error("play failed: " + e.message));
});

// Wait for playback to start, then give the tone meter five seconds to hear something.
let toneAudible = false;
for (let i = 0, playingSince = null; i < 60 && !toneAudible; i++) {
  await sleep(500);
  const s = await snapshot();
  if (s.readyState < 3 || s.time === 0) continue;
  playingSince ??= i;
  toneAudible = s.tone?.track != null;
  if (i - playingSince >= 10) break;
}
await page.evaluate(() => window.spike.captions(true));
await sleep(6000);

const report = { browser: which, url, toneAudible };
report.player = await page.evaluate(() => window.spike.player);
report.tracks = await page.evaluate(() => window.spike.tracks());
report.before = await snapshot();
report.switches = [];

const count = report.tracks.length;
if (count < 2) {
  // Nothing to switch between, or the stream never loaded. The events say which.
  report.note = `the page lists ${count} audio track(s); no switches were tried`;
  report.events = await page.evaluate(() => window.spike.events);
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  process.exit(1);
}
// There and back, ending on a second visit to the last track.
const order = [...Array(count).keys()].slice(1).concat([0, count - 1]);
for (const to of order) {
  const before = await snapshot();
  const asked = Date.now();
  await page.evaluate((i) => window.spike.switchTo(i), to);
  let heardAfterMs = null;
  let fetchedAfterMs = null;
  let done = null;
  let minReadyState = 4;
  const samples = [];
  // Until the switch is confirmed and four more seconds have been watched, or ten seconds.
  while (Date.now() - asked < 10_000 && !(done != null && Date.now() - done > 4000)) {
    await sleep(50);
    const s = await snapshot();
    samples.push(s);
    minReadyState = Math.min(minReadyState, s.readyState);
    if (heardAfterMs == null && s.tone?.track === to) heardAfterMs = Date.now() - asked;
    fetchedAfterMs ??= await fetchedAfter(to, asked);
    if (done == null && (toneAudible ? heardAfterMs : fetchedAfterMs) != null) done = Date.now();
  }
  const after = await snapshot();
  const wallSeconds = (Date.now() - asked) / 1000;
  // Of the samples from the first time the new track was heard, how many heard it.
  const since = samples.slice(samples.findIndex((s) => s.tone?.track === to));
  const heardShare =
    heardAfterMs == null
      ? null
      : +(since.filter((s) => s.tone?.track === to).length / since.length).toFixed(2);
  report.switches.push({
    to,
    name: report.tracks[to].name,
    heardAfterMs,
    heardShare,
    // The track heard at each 50 ms sample, "-" for none: "0000022222".
    heard: samples.map((s) => s.tone?.track ?? "-").join(""),
    fetchedAfterMs,
    behindLiveBefore: before.behindLive,
    behindLiveAfter: after.behindLive,
    behindWallBefore: before.behindWall,
    behindWallAfter: after.behindWall,
    // Playback kept moving if the clock advanced about as much as the wall did.
    clockAdvanced: +(after.time - before.time).toFixed(2),
    wallSeconds: +wallSeconds.toFixed(2),
    minReadyState,
    cuesBefore: before.cues,
    cuesAfter: after.cues,
    selectedAfter: after.selected,
    toneAfter: after.tone,
  });
}

report.textTracks = await page.evaluate(() =>
  Array.from(document.getElementById("v").textTracks).map((t) => ({
    kind: t.kind,
    label: t.label,
    language: t.language,
    mode: t.mode,
    cues: t.cues?.length ?? null,
  })),
);
report.events = await page.evaluate(() => window.spike.events);
console.log(JSON.stringify(report, null, 2));
await browser.close();
