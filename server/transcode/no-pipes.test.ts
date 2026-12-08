import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { loadConfig } from "../config";
import { filterLineup, type DeviceLineupEntry } from "../core";
import { createDevice, tunerInUse } from "../device";
import { createRuntime } from "../runtime";
import { fixture, startFakeDevice, type FakeDevice } from "../testing";
import { captureLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import { createTranscoder } from "./index";

// What Node gives back when the server has no file descriptor left for a
// child's pipes (EMFILE): a child with no id and no streams, which then
// reports why. Seen with `ulimit -n 64` on Node 22. Only `spawn` is stood
// in for: the fake device makes its samples with the real `execFile`.
vi.mock(import("node:child_process"), async (original) => ({
  ...(await original()),
  spawn: (() => {
    const child = new EventEmitter() as EventEmitter & { kill: () => boolean };
    child.kill = () => false;
    process.nextTick(() => {
      child.emit("error", new Error("spawn ffmpeg EMFILE"));
      child.emit("close", -24, null);
    });
    return child;
  }) as never,
}));

const [CHANNEL] = filterLineup(
  JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[],
);

let fake: FakeDevice;
let folder: string;
beforeAll(async () => {
  fake = await startFakeDevice();
  folder = await mkdtemp(join(tmpdir(), "discord-tv-transcode-"));
}, 120_000);
afterAll(async () => {
  await fake.stop();
  await rm(folder, { recursive: true, force: true });
});

test("an ffmpeg that cannot be given its pipes fails the one channel, not the server", async () => {
  const clock = new FakeClock();
  const { log, entries } = captureLog(clock);
  const config = loadConfig({
    PASSCODE: "not used here",
    DEVICE_URL: fake.url,
    DEVICE_STREAM_URL: fake.streamUrl,
    HLS_DIR: join(folder, "hls"),
  });
  const runtime = createRuntime({ clock, log, sessions: config.sessions });
  const device = createDevice({ config, runtime, log });
  await device.start();
  const transcoder = createTranscoder({ config, runtime, log, device });

  const started = transcoder.start(CHANNEL!.number);
  await expect(started.ready).rejects.toMatchObject({ code: "tune_failed" });
  expect(await started.ended).toMatchObject({ code: "tune_failed" });
  expect(entries().at(-1)).toMatchObject({
    event: "transcode_failed",
    reason: "ffmpeg could not be run: spawn ffmpeg EMFILE",
  });
  await vi.waitFor(() => expect(fake.tuners().filter(tunerInUse)).toEqual([]));

  await transcoder.stop();
  await device.stop();
});
