// Serve the test page, hls.js and one HLS folder, and remember what was asked for.
//
//   node spikes/audio/serve.mjs <hls dir> [port]
//
// GET /            the test page
// GET /hls.js      the workspace's hls.js
// GET /hls/...     files from <hls dir>, never cached
// GET /log         every /hls/ request so far, as JSON. A native player gives
//                  no events, so which rendition it fetches is read from here.
//
// It listens on every interface so a phone on the home network can open it.
// Throwaway code for ticket 3.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const hlsDir = process.argv[2];
const port = Number(process.argv[3] ?? 8765);
if (!hlsDir) {
  console.error("usage: node serve.mjs <hls dir> [port]");
  process.exit(2);
}

// hls.js is installed for the site package, not at the root.
const hlsJs = createRequire(join(here, "../../site/package.json")).resolve(
  "hls.js/dist/hls.js",
);

const types = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".m4s": "video/iso.segment",
  ".mp4": "video/mp4",
  ".ts": "video/mp2t",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
};

const log = [];

function send(res, path) {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[extname(path)] ?? "application/octet-stream",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  // ffmpeg deletes old segments, so a file can vanish between the check and the read.
  createReadStream(path)
    .on("error", () => res.destroy())
    .pipe(res);
}

createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, "http://x");
  } catch {
    return res.writeHead(400).end();
  }
  if (url.pathname === "/") return send(res, join(here, "index.html"));
  if (url.pathname === "/hls.js") return send(res, hlsJs);
  if (url.pathname === "/log") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(log));
  }
  if (url.pathname.startsWith("/hls/")) {
    const rel = normalize(url.pathname.slice(5));
    if (rel.startsWith("..")) return res.writeHead(400).end();
    log.push({ t: Date.now(), path: rel, agent: req.headers["user-agent"] });
    return send(res, join(hlsDir, rel));
  }
  res.writeHead(404).end();
}).listen(port, "0.0.0.0", () => {
  console.log(`http://localhost:${port}/  serving ${hlsDir}`);
});
