// Reading a reply with a size limit, and writing a file whole: shared by the
// guide download and the logos.
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * The reply's bytes, refused once they pass `max`.
 *
 * @param what What the reply is, for the error: "the guide".
 */
export async function readLimited(
  response: Response,
  max: number,
  what: string,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Node types the body's chunks as `any`. They are bytes.
  const body = response.body as ReadableStream<Uint8Array> | null;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > max) throw new Error(`${what} is too large`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Writes a file beside its old self and renames it over, so that a stop in
 * the middle leaves one or the other, never half. Makes its folder first.
 */
export async function replaceFile(
  file: string,
  data: string | Uint8Array,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const partial = `${file}.partial`;
  await writeFile(partial, data);
  await rename(partial, file);
}
