import { execFile } from "node:child_process";
import { basename, dirname } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface ProbedStream {
  codec_type: "video" | "audio";
  codec_name: string;
  field_order?: string;
  /** 1 when the pictures carry closed captions. */
  closed_captions?: number;
  width?: number;
  height?: number;
  r_frame_rate: string;
  channels?: number;
  nb_read_packets: string;
  tags?: { language?: string };
}

export interface ProbedPacket {
  stream_index: number;
  pts: number;
  dts: number;
  /** `K` for a key frame, `C` for a packet the demuxer found corrupt. */
  flags: string;
}

async function ffprobe<T>(path: string, show: string[]): Promise<T> {
  const { stdout } = await run(
    "ffprobe",
    [...["-v", "error", "-of", "json"], ...show, path],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(stdout) as T;
}

/** The streams ffprobe finds in a transport stream file. */
export async function probeStreams(path: string): Promise<ProbedStream[]> {
  // Captions only show once the pictures have been decoded.
  const show = ["-count_frames", "-count_packets", "-show_streams"];
  return (await ffprobe<{ streams: ProbedStream[] }>(path, show)).streams;
}

/** Every packet in a transport stream file, in the order it is stored. */
export async function probePackets(path: string): Promise<ProbedPacket[]> {
  return (await ffprobe<{ packets: ProbedPacket[] }>(path, ["-show_packets"]))
    .packets;
}

/** The caption text ffmpeg decodes from a file's pictures, as SubRip. */
export async function decodeCaptions(path: string): Promise<string> {
  // Run beside the file, so that its folder's name needs no escaping.
  const { stdout } = await run(
    "ffmpeg",
    [
      ...["-v", "error", "-f", "lavfi"],
      ...["-i", `movie=${basename(path)}[out0+subcc]`],
      ...["-map", "0:s", "-f", "srt", "-"],
    ],
    { cwd: dirname(path) },
  );
  return stdout;
}
