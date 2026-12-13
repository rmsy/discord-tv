import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startFakeDevice, type FakeDevice } from "./fake-device";
import { startHomeServer } from "./home-server";

describe("startHomeServer", () => {
  let fake: FakeDevice;
  beforeAll(async () => {
    fake = await startFakeDevice();
  }, 120_000);
  afterAll(() => fake.stop());

  test("rejects with what the server said, if it stops first", async () => {
    await expect(
      startHomeServer({ fake, env: { PASSCODE: "" } }),
    ).rejects.toThrow("PASSCODE is not set");
  }, 30_000);

  test("does not try again on a port the test chose", async () => {
    const taken = createServer().listen(0, "127.0.0.1");
    await once(taken, "listening");
    try {
      const { port } = taken.address() as AddressInfo;
      await expect(
        startHomeServer({ fake, env: { PORT: String(port) } }),
      ).rejects.toThrow("EADDRINUSE");
    } finally {
      await new Promise((resolve) => taken.close(resolve));
    }
  }, 30_000);
});
