// What the video engine's browser test plays: the fake device's MPEG-2 sample,
// through the ffmpeg command the two check tickets settled on, served the way
// the home server will serve it. Until the home server exists (#17, #30) this
// stands in for it. Nothing here imports server code.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { createInterface } from "node:readline";

const repo = join(import.meta.dirname, "..", "..");

/** The channel played: one of the fake device's MPEG-2 channels. */
const CHANNEL = "5.1";

export interface TestStream {
  /** The page that runs the engine, with the stream and passcode in its address. */
  pageUrl: string;
  /** The same page with a passcode the stream refuses. */
  pageUrlWithPasscode(passcode: string): string;
  /** How far behind live the page is told to play. */
  targetDelayMs: number;
  /** Every request for the stream so far, oldest first. */
  requests(): StreamRequest[];
  stop(): Promise<void>;
}

export interface StreamRequest {
  /** The path asked for, without its query. */
  path: string;
  /** Whether the query carried the passcode. */
  authorized: boolean;
  at: number;
}

const PASSCODE = "open sesame & more";
const TARGET_DELAY_MS = 8000;

function run(command: string, args: string[], cwd: string): ChildProcess {
  const child = spawn(command, args, {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  child.on("error", (error) => console.error(`${command}: ${error.message}`));
  return child;
}

async function stopProcess(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await once(child, "exit");
}

type Stop = () => Promise<unknown>;

/** Starts a server on a free port, and adds what closes it to `stops`. */
async function listen(server: Server, stops: Stop[]): Promise<string> {
  stops.push(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function until(what: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 60_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const contentTypes: Record<string, string> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
};

/** Serves one folder. A file that is not there is a 404, never an error. */
function serveFolder(
  folder: string,
  path: string,
  response: ServerResponse,
) {
  const file = join(folder, path);
  if (!file.startsWith(folder)) {
    response.writeHead(404).end();
    return;
  }
  const stream = createReadStream(file);
  stream.on("open", () => {
    response.writeHead(200, {
      "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    stream.pipe(response);
  });
  stream.on("error", () => {
    if (!response.headersSent) response.writeHead(404);
    response.end();
  });
}

/**
 * Starts the fake device, transcodes its channel 5.1 to HLS with captions
 * and both audio tracks, and serves the stream and the engine's test page
 * from two origins, as the site and the home server are.
 */
export async function startTestStream(): Promise<TestStream> {
  const work = await mkdtemp(join(tmpdir(), "discord-tv-engine-"));
  const hls = join(work, "hls");
  const pageFolder = join(work, "page");
  const stops: Stop[] = [
    () => rm(work, { recursive: true, force: true }),
  ];
  const stop = async () => {
    for (const each of stops.splice(0).reverse()) await each();
  };

  try {
    // The page: the engine's harness, built by itself while the stream gets
    // going.
    const build = run(
      process.execPath,
      [
        join("node_modules", "vite", "bin", "vite.js"),
        "build",
        "--config",
        join("src", "video", "harness", "vite.config.js"),
        "--outDir",
        pageFolder,
        "--emptyOutDir",
        "--logLevel",
        "warn",
      ],
      join(repo, "site"),
    );
    stops.push(() => stopProcess(build));
    const built = once(build, "exit") as Promise<[number | null]>;

    // The fake device, as a process of its own.
    const device = run(
      process.execPath,
      ["--import", "tsx", join("testing", "main.ts")],
      join(repo, "server"),
    );
    stops.push(() => stopProcess(device));
    const [line] = (await once(
      createInterface({ input: device.stdout! }),
      "line",
    )) as [string];
    const { streamUrl } = JSON.parse(line) as { streamUrl: string };

    // docs/findings/captions.md and audio.md: x264 carries the captions, and
    // each audio track is its own rendition.
    const ffmpeg = run(
      "ffmpeg",
      [
        ...["-hide_banner", "-loglevel", "error"],
        ...["-fflags", "+genpts+discardcorrupt"],
        // A second of study is enough for MPEG-2, and keeps the playlist's
        // clock within about a second of the real one.
        ...["-analyzeduration", "1000000"],
        ...["-i", `${streamUrl}/auto/v${CHANNEL}`],
        ...["-map", "0:v:0", "-map", "0:a:0", "-map", "0:a:1"],
        ...["-vf", "bwdif=mode=send_frame:parity=auto:deint=interlaced"],
        ...["-pix_fmt", "yuv420p"],
        ...["-c:v", "libx264", "-a53cc", "1", "-preset", "veryfast"],
        ...["-profile:v", "high", "-crf", "21", "-sc_threshold", "0"],
        ...["-force_key_frames", "expr:gte(t,n_forced*2)"],
        ...["-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "160k"],
        ...["-f", "hls", "-hls_time", "2", "-hls_list_size", "10"],
        "-hls_flags",
        "delete_segments+independent_segments+program_date_time+temp_file",
        ...["-hls_segment_type", "mpegts"],
        ...["-hls_segment_filename", join(hls, "%v", "seg_%05d.ts")],
        ...["-master_pl_name", "master-ffmpeg.m3u8"],
        "-var_stream_map",
        "v:0,agroup:aud a:0,agroup:aud,language:eng,default:yes a:1,agroup:aud,language:spa",
        join(hls, "%v", "index.m3u8"),
      ],
      work,
    );
    stops.push(() => stopProcess(ffmpeg));

    // Ready once the picture and both audio tracks reach back past the
    // target delay, so that the first page to open can start on it.
    const segments = async (rendition: number) => {
      const playlist = await readFile(
        join(hls, String(rendition), "index.m3u8"),
        "utf8",
      ).catch(() => "");
      return playlist.split("\n").filter((each) => each.endsWith(".ts")).length;
    };
    await until("the stream's first segments", async () => {
      if (ffmpeg.exitCode !== null) throw new Error("ffmpeg stopped");
      const counts = await Promise.all([0, 1, 2].map(segments));
      return counts.every((count) => count >= SEGMENTS_BEFORE_READY);
    });
    const [buildCode] = await built;
    if (buildCode !== 0) throw new Error("The harness page did not build");

    // The labelled master playlist, as the home server will write it:
    // ffmpeg's own names every track "audio_N". Its stream line has this
    // run's real codecs and size, so that one line is kept.
    const ffmpegMaster = await readFile(
      join(hls, "master-ffmpeg.m3u8"),
      "utf8",
    );
    const streamLine = ffmpegMaster
      .split("\n")
      .find((each) => each.startsWith("#EXT-X-STREAM-INF"));
    if (!streamLine) throw new Error("ffmpeg wrote no stream line");
    const media = (name: string, language: string, rendition: number) =>
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${name}",LANGUAGE="${language}",` +
      `DEFAULT=${rendition === 1 ? "YES" : "NO"},AUTOSELECT=YES,CHANNELS="2",URI="${rendition}/index.m3u8"`;
    await writeFile(
      join(hls, "index.m3u8"),
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        media("English", "en", 1),
        media("Spanish", "es", 2),
        streamLine.replace(/AUDIO="[^"]*"/, 'AUDIO="aud"'),
        "0/index.m3u8",
        "",
      ].join("\n"),
    );

    // The home server's part: /hls/<channel>/…, the passcode in the query of
    // every request, a refusal the page can read from another origin.
    const requests: StreamRequest[] = [];
    const prefix = `/hls/${CHANNEL}/`;
    const homeServer = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://home");
      const authorized = url.searchParams.get("passcode") === PASSCODE;
      requests.push({ path: url.pathname, authorized, at: Date.now() });
      response.setHeader("Access-Control-Allow-Origin", "*");
      if (!authorized) {
        response.writeHead(401, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "unauthorized" }));
      } else if (!url.pathname.startsWith(prefix)) {
        response.writeHead(404).end();
      } else {
        serveFolder(hls, url.pathname.slice(prefix.length), response);
      }
    });
    const homeServerUrl = await listen(homeServer, stops);

    const site = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://site");
      serveFolder(
        pageFolder,
        pathname === "/" ? "index.html" : pathname,
        response,
      );
    });
    const siteUrl = await listen(site, stops);

    const pageUrlWithPasscode = (passcode: string) =>
      `${siteUrl}/?${new URLSearchParams({
        server: homeServerUrl,
        playlist: `${prefix}index.m3u8`,
        passcode,
        target: String(TARGET_DELAY_MS),
      }).toString()}`;

    return {
      pageUrl: pageUrlWithPasscode(PASSCODE),
      pageUrlWithPasscode,
      targetDelayMs: TARGET_DELAY_MS,
      requests: () => [...requests],
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
