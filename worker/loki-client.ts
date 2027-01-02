// Ported 1:1 from src-tauri/src/loki.rs (and src-tauri/src/crusades.rs) - keep them in sync.
// This is the CORS-workaround proxy the web build needs in place of that Rust code (a browser
// can't call Snowprint directly). The *WithSession exports (fetchCrusadeDataWithSession,
// fetchLeaderboardDataWithSession) and the exported bootstrapSession/Session/environmentConfig are
// TypeScript-only, used by worker/poller.ts to reuse one session across many calls - no Rust
// equivalent needed since Tauri never runs the poller.
import md5 from "js-md5";

// Confirmed via real Proxyman captures: the actual game client reuses this exact trio unchanged
// across APP_START, CONNECT, and GET_PLAYER in the same session - not re-derived per call. Same
// values on both prod and QA. Refreshed 2026-09-18 from a fresh prod capture (only prod - QA's
// value is assumed unchanged, not independently reconfirmed this time).
const GAME_CONFIG_VERSION = "d885a41a5ee4d1617ce6f69accbb0610";
const MULTI_CONFIG_VERSION = "e5a998c56f2c7fe0fcbe4108e22a4bb5";
const INSTALL_ID = "541ac316-4bc3-4d48-8d22-59cc9ca423e1";
// Device identity copied from a real APP_START captured from the actual macOS game client.
const DEVICE_ID = "1018676D-2ABE-5852-8EFF-270929BC5630";
const DEVICE_OS = "Mac OS X 27.3.0";
const DEVICE_TYPE = "Mac14,7";
const LOCALE = "en-US";
const PLATFORM = "macOS";
const STORE = "WebStore";
const DISTRIBUTION = "Desktop";
const COUNTRY_CODE = "ZZ";

interface EnvironmentConfig {
  baseUrl: string;
  // Same host/session as baseUrl's player/player2 tree, but game-event calls (GET_CRUSADE and
  // friends) live under a different path and need their own signed envelope - see below.
  gameEventBaseUrl: string;
  environmentId: string;
  bundleId: string;
  jenkinsBuildBranchInfo: string;
  builtInMultiConfigVersion: string;
}

// Per-environment fields. Device/hardware fingerprint fields in CONNECT are copied verbatim from a
// real prod CONNECT captured from the actual macOS game client and are sent on both environments.
const PROD_CONFIG: EnvironmentConfig = {
  baseUrl: "https://api-live.loki.snowprintstudios.com/player/player2/userId",
  gameEventBaseUrl: "https://api-live.loki.snowprintstudios.com/game-event/game3/userId",
  environmentId: "live-loki",
  bundleId: "com.snowprintstudios.tacticus",
  jenkinsBuildBranchInfo: "release",
  // Refreshed 2026-09-18 from a fresh prod capture.
  builtInMultiConfigVersion: "2eb1edf4742696b9a352f5d184641b20",
};

// gameEventBaseUrl here is derived by analogy with prod (same api-staging host, same
// player/player2 -> game-event/game3 swap) - unconfirmed by a real QA capture, unlike everything
// else in this file.
const QA_CONFIG: EnvironmentConfig = {
  baseUrl: "https://api-staging.loki.snowprintstudios.com/player/player2/userId",
  gameEventBaseUrl: "https://api-staging.loki.snowprintstudios.com/game-event/game3/userId",
  environmentId: "staging-loki",
  bundleId: "com.snowprintstudios.loki.qa",
  jenkinsBuildBranchInfo: "staging",
  builtInMultiConfigVersion: "34c80d71f65bd74deb6ba74f01d1c725",
};

export function environmentConfig(environment: string): EnvironmentConfig {
  if (environment === "prod") return PROD_CONFIG;
  if (environment === "qa") return QA_CONFIG;
  throw new Error(`Unknown environment: ${environment}`);
}

function envelope(playerEventType: string, playerEventData: unknown, config: EnvironmentConfig) {
  return {
    playerEvent: {
      playerEventType,
      playerEventData,
      universeVersion: "universe_not_needed",
      gameConfigVersion: GAME_CONFIG_VERSION,
      createdOn: String(Date.now()),
      multiConfigVersion: MULTI_CONFIG_VERSION,
    },
    builtInMultiConfigVersion: config.builtInMultiConfigVersion,
    installId: INSTALL_ID,
  };
}

interface PostResult {
  parsed: any;
  // The exact response bytes, kept alongside `parsed` so a caller that only needs to store the
  // response (worker/poller.ts) never has to JSON.stringify(parsed) back into a string - that
  // would just recreate (at real CPU cost) the exact text already sitting right here. `parsed` is
  // only needed for in-memory decisions and the SUCCESS check every caller already required.
  text: string;
}

async function post(url: string, body: unknown): Promise<PostResult> {
  // Without an explicit timeout, a stalled connection would hang the request forever - matches
  // the 20s reqwest timeout on the Rust side, added after a real hung request froze the whole app.
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  }).catch((e) => {
    throw new Error(`request to ${url} failed: ${e}`);
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${url} returned HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`failed to parse JSON response from ${url}: ${e}`);
  }

  // HTTP 200 doesn't guarantee app-level success - surface eventResult failures explicitly rather
  // than letting a downstream call fail confusingly on missing data.
  if (parsed?.eventResult?.eventResultType !== "SUCCESS") {
    throw new Error(`${url} returned an application error: ${JSON.stringify(parsed)}`);
  }
  return { parsed, text };
}

export interface Session {
  config: EnvironmentConfig;
  baseUrl: string;
  sessionId: string;
}

// APP_START -> CONNECT, matching the real client's boot sequence (confirmed via Proxyman
// capture). CONNECT exchanges the account's clientSecret/snowId for a sessionId; every call
// after that uses the sessionId-suffixed URL. Shared by every function that needs a session
// (GET_PLAYER, GET_CRUSADE, GET_LEADERBOARD_2, ...) since the sessionId is valid across both the
// player/player2 and game-event/game3 URL trees, not just the one it was minted under. Exported so
// worker/poller.ts (the scheduled background poller) can bootstrap once and reuse the same Session
// across many calls, both within and across cron ticks - every other caller here still gets a
// fresh session per call via the *FromLoki wrappers below.
export async function bootstrapSession(environment: string, userId: string, clientSecret: string, snowId: string): Promise<Session> {
  const config = environmentConfig(environment);
  const baseUrl = `${config.baseUrl}/${userId}`;

  const appStartBody = envelope(
    "APP_START",
    {
      appId: "loki",
      apiVersion: "0.1",
      os: DEVICE_OS,
      deviceType: DEVICE_TYPE,
      deviceName: "",
      deviceId: DEVICE_ID,
      locale: LOCALE,
      userId,
      appVersion: "1.45.68.3243",
      universeVersion: "universe_not_needed",
      installId: INSTALL_ID,
      platform: PLATFORM,
      store: STORE,
      distribution: DISTRIBUTION,
      countryCode: COUNTRY_CODE,
      storefrontCountryCode: "NotAvailable",
    },
    config,
  );
  await post(baseUrl, appStartBody);

  const connectData: Record<string, unknown> = {
    userId,
    clientSecret,
    deviceData: {
      installId: INSTALL_ID,
      deviceId: DEVICE_ID,
      countryCode: COUNTRY_CODE,
      locale: LOCALE,
      manufacturer: "EditorManufacturer",
      model: DEVICE_TYPE,
      os: DEVICE_OS,
      buildString: "1.45.68.3243",
      screenWidth: 642,
      screenHeight: 1942,
      platform: PLATFORM,
      store: STORE,
      distribution: DISTRIBUTION,
      ram: 16384,
      environmentId: config.environmentId,
      jenkinsBuildBranchInfo: config.jenkinsBuildBranchInfo,
      bundleId: config.bundleId,
      graphicsDeviceName: "Apple M2",
      graphicsShaderLevel: 50,
      graphicsMemorySize: 12124,
      processorType: "Apple M2",
      supportedTextureFormats: "ASTC",
    },
  };
  // QA's credentials file has no snowId at all, and a real captured QA CONNECT request omits the
  // field entirely rather than sending it empty - match that instead of sending "".
  if (snowId) connectData.snowId = snowId;

  const connectBody = envelope("CONNECT", connectData, config);
  const { parsed: connectResponse } = await post(baseUrl, connectBody);
  const sessionId = connectResponse?.eventResult?.eventResponseData?.userData?.sessionId;
  if (!sessionId) {
    throw new Error("CONNECT response didn't contain a sessionId - is clientSecret/snowId correct?");
  }

  return { config, baseUrl, sessionId };
}

// GET_PLAYER needs no dynamic parameters at all and returns the player's full state (roster,
// resources, progress - including the expeditions board), not anything specific to a particular
// live event.
export async function fetchPlayerDataFromLoki(
  environment: string,
  userId: string,
  clientSecret: string,
  snowId: string,
): Promise<unknown> {
  const { config, baseUrl, sessionId } = await bootstrapSession(environment, userId, clientSecret, snowId);
  const sessionUrl = `${baseUrl}/sessionId/${sessionId}`;
  const getPlayerBody = envelope("GET_PLAYER", { storefrontCountryCode: "NotAvailable" }, config);
  const { parsed } = await post(sessionUrl, getPlayerBody);
  return parsed;
}

// Reverse-engineered this session from 5 real captures (2 different gameEventTypes) - every
// sample matched exactly. Only these 5 fields feed the hash; createdOn, age,
// multiConfigVersion, installId, and sessionId do not, and can't explain a mismatch. eventData
// must be signed as the exact compact-JSON bytes actually sent - if it's ever mutated after being
// built, re-sign after the mutation, not before.
const GAME_EVENT_SALT = "Sp#!";
const UNIVERSE_VERSION = "universe_not_needed";

// A real GET_CRUSADE captured from the actual game client carries exactly the same config trio as
// APP_START/CONNECT, so game events share the constants above instead of having their own.
// If the server ever rejects these ("Could not find gameConfig ..."), recapture from any current
// live call - the whole client moves to a new generation at once.
const GAME_EVENT_GAME_CONFIG_VERSION = GAME_CONFIG_VERSION;
const GAME_EVENT_MULTI_CONFIG_VERSION = MULTI_CONFIG_VERSION;
// Only confirmed for prod, like EnvironmentConfig.gameEventBaseUrl - unconfirmed for QA.
const GAME_EVENT_BUILT_IN_MULTI_CONFIG_VERSION = PROD_CONFIG.builtInMultiConfigVersion;

export function gameEventChecksum(eventId: string, gameEventType: string, eventData: unknown): string {
  const eventDataStr = JSON.stringify(eventData);
  const combined = `${GAME_EVENT_SALT}${eventId}${gameEventType}${UNIVERSE_VERSION}${GAME_EVENT_GAME_CONFIG_VERSION}${eventDataStr}`;
  return md5(combined).toUpperCase();
}

// GET_CRUSADE and friends live under a different envelope family than GET_PLAYER/CONNECT - a
// "gameEvents" array (only ever one entry here) instead of a single "playerEvent", each entry
// individually signed with "d". The response mirrors that: "eventResults" (plural, array) instead
// of "eventResult".
function gameEventEnvelope(gameEventType: string, eventData: unknown) {
  const eventId = crypto.randomUUID();
  const d = gameEventChecksum(eventId, gameEventType, eventData);
  return {
    gameEvents: [
      {
        metaData: { rewards: [] },
        gameEventType,
        eventData,
        eventId,
        // Not part of the "d" signature and not validated server-side as far as we've seen - the
        // real client's value here drifts (seemingly a client-local cache-freshness hint), so a
        // fixed placeholder is fine.
        age: 0,
        createdOn: String(Date.now()),
        universeVersion: UNIVERSE_VERSION,
        gameConfigVersion: GAME_EVENT_GAME_CONFIG_VERSION,
        multiConfigVersion: GAME_EVENT_MULTI_CONFIG_VERSION,
        d,
      },
    ],
    installId: INSTALL_ID,
    builtInMultiConfigVersion: GAME_EVENT_BUILT_IN_MULTI_CONFIG_VERSION,
  };
}

async function postGameEvent(url: string, body: unknown): Promise<PostResult> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  }).catch((e) => {
    throw new Error(`request to ${url} failed: ${e}`);
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${url} returned HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`failed to parse JSON response from ${url}: ${e}`);
  }

  if (parsed?.eventResults?.[0]?.eventResultType !== "SUCCESS") {
    throw new Error(`${url} returned an application error: ${JSON.stringify(parsed)}`);
  }
  return { parsed, text };
}

// Session-accepting variant of fetchCrusadeDataFromLoki below, for a caller that already has a
// bootstrapped Session and wants to reuse it (worker/poller.ts, across many calls/ticks) instead
// of paying for a fresh APP_START+CONNECT every time. Returns both `parsed` (for the poller's own
// in-memory phase/id decisions) and `text` (the exact response bytes, so the poller can store it
// verbatim instead of re-serializing `parsed` back into a string at real CPU cost).
export async function fetchCrusadeDataWithSession(session: Session, userId: string): Promise<PostResult> {
  const gameEventUrl = `${session.config.gameEventBaseUrl}/${userId}/sessionId/${session.sessionId}`;
  const body = gameEventEnvelope("GET_CRUSADE", {});
  return postGameEvent(gameEventUrl, body);
}

// GET_CRUSADE returns the current crusade season's phase schedule and per-planet faction
// ownership/points - not anything specific to a single planet.
export async function fetchCrusadeDataFromLoki(
  environment: string,
  userId: string,
  clientSecret: string,
  snowId: string,
): Promise<unknown> {
  const session = await bootstrapSession(environment, userId, clientSecret, snowId);
  const { parsed } = await fetchCrusadeDataWithSession(session, userId);
  return parsed;
}

// Session-accepting variant, same reasoning as fetchCrusadeDataWithSession above.
export async function fetchPvpStateWithSession(session: Session, userId: string, playerPosition: number): Promise<PostResult> {
  const gameEventUrl = `${session.config.gameEventBaseUrl}/${userId}/sessionId/${session.sessionId}`;
  // forceOpponentRefresh is hardcoded false - never a caller-settable parameter. Re-rolling the 3
  // offered opponents may be a resource-costing in-game action, so this must never be exposed as
  // a way to force a reroll from TacOps.
  const body = gameEventEnvelope("GET_PVP_STATE", { playerPosition, leaguesVersion: null, forceOpponentRefresh: false });
  return postGameEvent(gameEventUrl, body);
}

// GET_PVP_STATE returns the 3 opponents currently offered for the player's next Arena match -
// each with their fielded characters/Machine of War, equipment, and the board they'll fight on.
// playerPosition comes from the ordinary GET_PLAYER call (PlayerResources.pvpPosition) - not
// re-derived here.
export async function fetchPvpStateFromLoki(
  environment: string,
  userId: string,
  clientSecret: string,
  snowId: string,
  playerPosition: number,
): Promise<unknown> {
  const session = await bootstrapSession(environment, userId, clientSecret, snowId);
  const { parsed } = await fetchPvpStateWithSession(session, userId, playerPosition);
  return parsed;
}

// GET_LEADERBOARD_2 reuses the ordinary playerEvent envelope (no "d" signature needed - only
// game-event/game3 calls are signed) but needs the sessionId in the URL path, not just in the
// body, or the server rejects it with "requires secured communication". leaderboardIds must
// already carry their type prefix (crusadePlayer:/crusadeFaction:/crusadeGuild:) - a
// missing/wrong prefix doesn't error, it silently echoes the id back with no entries.
export async function fetchLeaderboardDataFromLoki(
  environment: string,
  userId: string,
  clientSecret: string,
  snowId: string,
  leaderboardIds: string[],
): Promise<unknown> {
  const session = await bootstrapSession(environment, userId, clientSecret, snowId);
  const { parsed } = await fetchLeaderboardDataWithSession(session, userId, leaderboardIds);
  return parsed;
}

// Session-accepting variant, same reasoning as fetchCrusadeDataWithSession above.
export async function fetchLeaderboardDataWithSession(session: Session, userId: string, leaderboardIds: string[]): Promise<PostResult> {
  const sessionUrl = `${session.baseUrl}/sessionId/${session.sessionId}`;
  const leaderboards = leaderboardIds.map((leaderboardId) => ({ leaderboardId, participantId: userId }));
  const body = envelope("GET_LEADERBOARD_2", { leaderboards }, session.config);
  return post(sessionUrl, body);
}
