export interface AppTab {
  id: string;
  label: string;
  // Needs the Tauri runtime (a Rust command), so it can't work in the web build at all.
  desktopOnly?: boolean;
}

export const TABS: AppTab[] = [
  { id: "operations", label: "Operations" },
  { id: "status", label: "Status" },
  { id: "crusade", label: "Crusade" },
  { id: "monitor", label: "Monitor" },
  // Reads over a realtime websocket opened by the Rust side - there is no web equivalent.
  { id: "guildchat", label: "Guild Chat", desktopOnly: true },
  { id: "arena", label: "Arena" },
  { id: "onslaught", label: "Onslaught" },
  { id: "guildwar", label: "Guild War" },
  { id: "offenseteams", label: "Offense Teams" },
  { id: "characters", label: "Characters" },
  { id: "mows", label: "Machines of War" },
  { id: "coverage", label: "Board Coverage" },
  { id: "heroquests", label: "Hero Quests" },
];

/** The tabs that actually work on this platform - desktop-only ones are hidden on the web. */
export function tabsForPlatform(tabs: AppTab[], isDesktop: boolean): AppTab[] {
  return isDesktop ? tabs : tabs.filter((tab) => !tab.desktopOnly);
}

/**
 * The tab to open given a previously saved id: the saved one if it's still available on this
 * platform, else the first tab (covers a renamed/removed tab, and a desktop-only tab that was
 * saved from the desktop app but is now being opened on the web).
 */
export function resolveSavedTab(tabs: AppTab[], saved: string | null): string {
  return saved && tabs.some((tab) => tab.id === saved) ? saved : tabs[0].id;
}
