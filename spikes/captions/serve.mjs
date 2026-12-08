// Serve the test page and the HLS folders to the home network.
//
//   node spikes/captions/serve.mjs [port]
//
// No dependencies. Listens on every interface so a phone on the same Wi-Fi
// can open it. Throwaway code from a check ticket.
import { createServer } from 'node:http';
import { appendFile, createReadStream, mkdirSync, readdirSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] ?? 8099);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
};

// Newest playlist first, so the page opens on the channel that is running
// and not on what an earlier run left behind.
function streams() {
  const out = join(root, 'out');
  const written = (name) => statSync(join(out, name, 'index.m3u8'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  try {
    return readdirSync(out, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => written(b) - written(a));
  } catch {
    return [];
  }
}

createServer((req, res) => {
  let path;
  try {
    path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (path === '/streams.json') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(streams()));
    return;
  }
  if (path === '/report' && req.method === 'POST') {
    // What a browser says it sees (see index.html), one JSON line each.
    let body = '';
    req.on('data', (chunk) => { if (body.length < 10000) body += chunk; });
    req.on('end', () => {
      mkdirSync(join(root, 'out'), { recursive: true });
      const line = `${new Date().toISOString()} ${body.replace(/\s+/g, ' ')}\n`;
      appendFile(join(root, 'out', 'reports.log'), line, () => res.writeHead(204).end());
    });
    return;
  }
  // join() resolves any ".." in the path; nothing outside this folder is served.
  const file = join(root, path === '/' ? 'index.html' : path);
  if (!file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404).end('not found');
    return;
  }
  // ffmpeg deletes old segments and replaces the playlist every 2 seconds,
  // so the file can go between the check above and the read: no length is
  // promised, and a failed read ends the response instead of the server.
  const body = createReadStream(file);
  body.on('error', () => res.destroy());
  res.writeHead(200, {
    'content-type': types[extname(file)] ?? 'application/octet-stream',
    // Never let a browser reuse a playlist.
    'cache-control': 'no-store',
  });
  body.pipe(res);
}).listen(port, '0.0.0.0', () => {
  console.log(`http://localhost:${port}/`);
  for (const list of Object.values(networkInterfaces())) {
    for (const address of list ?? []) {
      if (address.family === 'IPv4' && !address.internal) {
        console.log(`http://${address.address}:${port}/  (other devices on this network)`);
      }
    }
  }
});
