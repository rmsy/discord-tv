import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tunerInUse } from "../device";
import type { FakeDevice } from "./fake-device";

export {
  FakeDevice,
  startFakeDevice,
  type FakeDeviceControls,
  type FakeDeviceOptions,
  type FakeTiming,
  type GuideRequest,
  type Reception,
  type TunerStatus,
} from "./fake-device";
export { fixture } from "./fixtures";
export {
  decodeCaptions,
  probePackets,
  probeStreams,
  type ProbedPacket,
  type ProbedStream,
} from "./probe";
export {
  captionLine,
  ensureSamples,
  SAMPLE_TICKS,
  type Samples,
} from "./samples";

/** The channels the fake device has a tuner on, as `status.json` says. */
export const tunersInUse = (fake: FakeDevice): (string | undefined)[] =>
  fake
    .tuners()
    .filter(tunerInUse)
    .map((tuner) => tuner.VctNumber);

const run = promisify(execFile);

/**
 * Every process whose command names `folder`, such as each ffmpeg writing
 * into a server's `config.hlsDir`: its process id and its whole command.
 */
export async function ffmpegsWriting(
  folder: string,
): Promise<{ pid: number; command: string }[]> {
  const { stdout } = await run("ps", ["-Awwo", "pid=,args="]);
  return stdout
    .split("\n")
    .filter((line) => line.includes(folder))
    .map((line) => {
      const [, pid = "", command = ""] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
      return { pid: Number(pid), command };
    });
}
