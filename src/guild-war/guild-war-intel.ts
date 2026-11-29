import type { GuildWarBattlefield, GuildWarCharacterSlot, GuildWarLineup, GuildWarMachineOfWar, GuildWarPlayer, GuildWarSite } from "../api/types";

// "Intel" is what's known about the enemy battlefield's sites, saved so it can be viewed again
// once the game hides them: after a full wipe the maps stay put but go back under fog of war.
// It's exported to/imported from a JSON file, so it can also be shared with guildmates.

export const INTEL_FORMAT = "tacops-guild-war-maps";
export const INTEL_VERSION = 1;
const STORAGE_KEY = "tacops.guildWarIntel";

const ROWS = 5;
const COLUMNS = 3;

export interface GuildWarIntelSite {
  // Grid position, same indexing as GuildWarBattlefield (row 0 is the front line). Sites are
  // matched by position, since that's what stays the same across a wipe.
  row: number;
  column: number;
  zoneType: string;
  boardId: string | null;
  spawnPointsSet: number | null;
  rarityCaps: string[] | null;
  players: [GuildWarPlayer, GuildWarPlayer];
}

export interface GuildWarIntel {
  format: typeof INTEL_FORMAT;
  version: typeof INTEL_VERSION;
  exportedAt: string;
  sites: GuildWarIntelSite[];
}

export function positionKey(row: number, column: number): string {
  return `${row},${column}`;
}

// Combat damage isn't intel - enemies come back at full strength after a wipe - and user ids
// aren't needed to display anything, so neither is kept.
function freshPlayer(player: GuildWarPlayer): GuildWarPlayer {
  return {
    userId: null,
    displayName: player.displayName,
    lineups: player.lineups.map((lineup) => ({
      characters: lineup.characters.map((character) => ({ ...character, defeated: false })),
      machineOfWar: lineup.machineOfWar ? { ...lineup.machineOfWar, defeated: false } : null,
      defeated: false,
    })),
  };
}

// Every revealed site on the battlefield. Hidden sites carry nothing worth saving.
export function buildIntel(battlefield: GuildWarBattlefield, now: Date = new Date()): GuildWarIntel {
  const sites: GuildWarIntelSite[] = [];
  battlefield.forEach((siteRow, row) => {
    siteRow.forEach((site, column) => {
      if (site.zoneType === null || site.players === null) return;
      sites.push({
        row,
        column,
        zoneType: site.zoneType,
        boardId: site.boardId,
        spawnPointsSet: site.spawnPointsSet,
        rarityCaps: site.rarityCaps,
        players: [freshPlayer(site.players[0]), freshPlayer(site.players[1])],
      });
    });
  });
  return { format: INTEL_FORMAT, version: INTEL_VERSION, exportedAt: now.toISOString(), sites };
}

export interface MergedBattlefield {
  battlefield: GuildWarBattlefield | null;
  // positionKey()s of the sites being shown from imported intel rather than the live game.
  importedPositions: Set<string>;
  // Positions where the live battlefield names a different map than the intel does - a sign the
  // intel is from another war, in which case none of it is applied.
  mismatchedPositions: number;
}

function emptyBattlefield(): GuildWarBattlefield {
  return Array.from({ length: ROWS }, (_, row) =>
    Array.from({ length: COLUMNS }, (_, column) => ({
      zoneId: positionKey(row, column),
      zoneType: null,
      rarityCaps: null,
      boardId: null,
      spawnPointsSet: null,
      players: null,
    })),
  );
}

// Fills the live battlefield's hidden sites from imported intel. Whatever the game currently
// shows always wins. With no live battlefield at all, the intel is shown on its own.
export function mergeIntel(live: GuildWarBattlefield | null, intel: GuildWarIntel | null): MergedBattlefield {
  const importedPositions = new Set<string>();
  if (!intel || intel.sites.length === 0) return { battlefield: live, importedPositions, mismatchedPositions: 0 };

  const intelByPosition = new Map(intel.sites.map((site) => [positionKey(site.row, site.column), site]));
  const base = live ?? emptyBattlefield();

  const mismatchedPositions = base.reduce(
    (total, siteRow, row) =>
      total +
      siteRow.filter((site, column) => {
        const known = intelByPosition.get(positionKey(row, column));
        return known !== undefined && site.zoneType !== null && site.zoneType !== known.zoneType;
      }).length,
    0,
  );
  if (mismatchedPositions > 0) return { battlefield: live, importedPositions, mismatchedPositions };

  const battlefield = base.map((siteRow, row) =>
    siteRow.map((site, column): GuildWarSite => {
      const known = intelByPosition.get(positionKey(row, column));
      if (!known || site.players !== null) return site;
      importedPositions.add(positionKey(row, column));
      const { zoneType, boardId, spawnPointsSet, rarityCaps, players } = known;
      return { zoneId: site.zoneId, zoneType, boardId, spawnPointsSet, rarityCaps, players };
    }),
  );
  return { battlefield, importedPositions, mismatchedPositions };
}

// ---- Parsing. An imported file is untrusted input, so it's rebuilt field by field. ----

type JsonObject = Record<string, unknown>;

function fail(what: string): never {
  throw new Error(`Not a valid guild war maps file: ${what}`);
}

function object(value: unknown, what: string): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonObject) : fail(what);
}

function array(value: unknown, what: string): unknown[] {
  return Array.isArray(value) ? value : fail(what);
}

function text(value: unknown, what: string): string {
  return typeof value === "string" ? value : fail(what);
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

// A board id ends up in an image URL (and, on desktop, a local file name), so only plain ids pass.
function boardIdOrNull(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value) ? value : null;
}

function parseUnit(value: unknown, what: string): GuildWarMachineOfWar {
  const unit = object(value, what);
  return {
    unitId: text(unit.unitId, `${what} id`),
    progressionIndex: optionalNumber(unit.progressionIndex),
    xpLevel: optionalNumber(unit.xpLevel),
    activeAbilityLevel: optionalNumber(unit.activeAbilityLevel),
    passiveAbilityLevel: optionalNumber(unit.passiveAbilityLevel),
    defeated: false,
  };
}

function parseCharacter(value: unknown): GuildWarCharacterSlot {
  const character = object(value, "character");
  return {
    ...parseUnit(character, "character"),
    rank: optionalNumber(character.rank),
    extraDamageProfiles: strings(character.extraDamageProfiles),
  };
}

function parseLineup(value: unknown): GuildWarLineup {
  const lineup = object(value, "lineup");
  return {
    characters: array(lineup.characters, "lineup characters").map(parseCharacter),
    machineOfWar: lineup.machineOfWar ? parseUnit(lineup.machineOfWar, "machine of war") : null,
    defeated: false,
  };
}

function parsePlayer(value: unknown): GuildWarPlayer {
  const player = object(value, "player");
  return {
    userId: null,
    displayName: typeof player.displayName === "string" ? player.displayName : null,
    lineups: array(player.lineups, "player lineups").map(parseLineup),
  };
}

function parseSite(value: unknown): GuildWarIntelSite {
  const site = object(value, "site");
  const row = optionalNumber(site.row);
  const column = optionalNumber(site.column);
  if (row === undefined || row >= ROWS || column === undefined || column >= COLUMNS) fail("site position");
  const players = array(site.players, "site players");
  if (players.length !== 2) fail("a site needs two players");
  return {
    row,
    column,
    zoneType: text(site.zoneType, "site zone type"),
    boardId: boardIdOrNull(site.boardId),
    spawnPointsSet: optionalNumber(site.spawnPointsSet) ?? null,
    rarityCaps: Array.isArray(site.rarityCaps) ? strings(site.rarityCaps) : null,
    players: [parsePlayer(players[0]), parsePlayer(players[1])],
  };
}

export function parseIntel(contents: string): GuildWarIntel {
  let json: unknown;
  try {
    json = JSON.parse(contents);
  } catch {
    fail("it isn't JSON");
  }
  const file = object(json, "no content");
  if (file.format !== INTEL_FORMAT) fail("unrecognized format");
  if (file.version !== INTEL_VERSION) fail(`unsupported version ${String(file.version)}`);
  return {
    format: INTEL_FORMAT,
    version: INTEL_VERSION,
    exportedAt: typeof file.exportedAt === "string" ? file.exportedAt : "",
    sites: array(file.sites, "no sites").map(parseSite),
  };
}

// ---- Persistence, so an import survives a reload. Best-effort: storage may be unavailable. ----

export function loadStoredIntel(): GuildWarIntel | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === null ? null : parseIntel(stored);
  } catch {
    return null;
  }
}

export function storeIntel(intel: GuildWarIntel | null): void {
  try {
    if (intel) localStorage.setItem(STORAGE_KEY, JSON.stringify(intel));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Worst case the import doesn't survive a reload.
  }
}
