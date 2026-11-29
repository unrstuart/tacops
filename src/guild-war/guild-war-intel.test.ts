import { describe, expect, it } from "vitest";
import { buildIntel, mergeIntel, parseIntel } from "./guild-war-intel";
import type { GuildWarBattlefield, GuildWarPlayer, GuildWarSite } from "../api/types";

function player(name: string): GuildWarPlayer {
  return {
    userId: "secret-user-id",
    displayName: name,
    lineups: [
      {
        characters: [{ unitId: "ultraTigurius", rank: 3, progressionIndex: 6, extraDamageProfiles: [], defeated: true }],
        machineOfWar: { unitId: "ultraDreadnought", defeated: true },
        defeated: true,
      },
    ],
  };
}

function revealed(zoneId: string, zoneType = "Trenches1"): GuildWarSite {
  return { zoneId, zoneType, rarityCaps: ["Epic"], boardId: "C1_02", spawnPointsSet: 0, players: [player("One"), player("Two")] };
}

function hidden(zoneId: string): GuildWarSite {
  return { zoneId, zoneType: null, rarityCaps: null, boardId: null, spawnPointsSet: null, players: null };
}

const battlefield = (front: GuildWarSite[]): GuildWarBattlefield => [front];

describe("buildIntel", () => {
  it("saves only revealed sites, at full strength and without user ids", () => {
    const intel = buildIntel(battlefield([revealed("a"), hidden("b")]));

    expect(intel.sites).toHaveLength(1);
    expect(intel.sites[0]).toMatchObject({ row: 0, column: 0, zoneType: "Trenches1" });
    const [first] = intel.sites[0].players;
    expect(first.userId).toBeNull();
    expect(first.lineups[0].defeated).toBe(false);
    expect(first.lineups[0].characters[0].defeated).toBe(false);
    expect(first.lineups[0].machineOfWar?.defeated).toBe(false);
  });
});

describe("parseIntel", () => {
  it("round-trips an exported file", () => {
    const intel = buildIntel(battlefield([revealed("a")]));

    expect(parseIntel(JSON.stringify(intel))).toEqual(intel);
  });

  it("rejects files that aren't guild war maps", () => {
    expect(() => parseIntel("nope")).toThrow("Not a valid guild war maps file");
    expect(() => parseIntel(JSON.stringify({ eventResult: {} }))).toThrow("unrecognized format");
  });

  it("rejects an off-grid site and drops an unsafe board id", () => {
    const intel = buildIntel(battlefield([revealed("a")]));

    expect(() => parseIntel(JSON.stringify({ ...intel, sites: [{ ...intel.sites[0], row: 5 }] }))).toThrow("site position");
    expect(parseIntel(JSON.stringify({ ...intel, sites: [{ ...intel.sites[0], boardId: "../../etc" }] })).sites[0].boardId).toBeNull();
  });
});

describe("mergeIntel", () => {
  const intel = buildIntel(battlefield([revealed("old-a"), revealed("old-b", "HQ")]));

  it("fills hidden sites by position and marks them as imported", () => {
    const merged = mergeIntel(battlefield([hidden("new-a"), hidden("new-b")]), intel);

    expect(merged.battlefield![0].map((s) => [s.zoneId, s.zoneType])).toEqual([
      ["new-a", "Trenches1"],
      ["new-b", "HQ"],
    ]);
    expect([...merged.importedPositions]).toEqual(["0,0", "0,1"]);
  });

  it("prefers what the game currently shows", () => {
    const live = revealed("a");
    const merged = mergeIntel(battlefield([live, hidden("b")]), intel);

    expect(merged.battlefield![0][0]).toBe(live);
    expect([...merged.importedPositions]).toEqual(["0,1"]);
  });

  it("applies nothing when a revealed site's map disagrees with the file", () => {
    const live = battlefield([revealed("a", "LandingPad2"), hidden("b")]);
    const merged = mergeIntel(live, intel);

    expect(merged.battlefield).toBe(live);
    expect(merged.mismatchedPositions).toBe(1);
    expect(merged.importedPositions.size).toBe(0);
  });

  it("shows the file on its own 5x3 grid when there's no live battlefield", () => {
    const merged = mergeIntel(null, intel);

    expect(merged.battlefield).toHaveLength(5);
    expect(merged.battlefield!.every((row) => row.length === 3)).toBe(true);
    expect(merged.importedPositions.size).toBe(2);
  });
});
