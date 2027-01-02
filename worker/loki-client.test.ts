import { describe, expect, it } from "vitest";
import { gameEventChecksum } from "./loki-client";

// Pinned against a real GET_CRUSADE captured from the actual game client - if this ever fails,
// GAME_CONFIG_VERSION in loki-client.ts has almost certainly rotated (the game updated) and needs
// re-capturing, not a bug in this function.
describe("gameEventChecksum", () => {
  it("matches a captured GET_CRUSADE checksum", () => {
    const d = gameEventChecksum("6c441688-7506-48b6-82da-e1c86fc20ba7", "GET_CRUSADE", {});
    expect(d).toBe("7C8EB4F177EC27DE98197F09BF1E04E7");
  });
});
