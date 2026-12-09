/**
 * Runs the fake device as a process of its own, for the end to end tests:
 *
 *     cd server && node --import tsx testing/main.ts [--port 0] [--stream-port 0] [--guide-time <ISO 8601>]
 *
 * Once it is ready it prints one line of JSON with its addresses. It stops on
 * SIGINT or SIGTERM, which `pnpm exec` does not always pass on: start it with
 * node.
 */
import { parseArgs } from "node:util";
import { startFakeDevice } from "./fake-device";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "0" },
    "stream-port": { type: "string", default: "0" },
    "guide-time": { type: "string" },
  },
});

const fake = await startFakeDevice({
  port: Number(values.port),
  streamPort: Number(values["stream-port"]),
  guideTime: values["guide-time"],
});
const { url, streamUrl, guideUrl, controlUrl } = fake;
console.log(JSON.stringify({ url, streamUrl, guideUrl, controlUrl }));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void fake.stop());
}
