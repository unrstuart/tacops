import { BoardImage } from "./BoardImage";
import { positionKey } from "../guild-war/guild-war-intel";
import type { GuildWarBattlefield, GuildWarSite } from "../api/types";

interface GuildWarMapGridProps {
  battlefield: GuildWarBattlefield;
  importedPositions: ReadonlySet<string>;
  onSelectSite: (row: number, column: number) => void;
}

function MapCell({ site, imported, onSelect }: { site: GuildWarSite; imported: boolean; onSelect: () => void }) {
  return (
    <div
      onClick={onSelect}
      // A fifth of the screen's height (less the gaps), so all five rows are visible at once.
      className={`relative flex h-[calc((100vh-3rem)/5)] min-h-24 cursor-pointer items-center justify-center overflow-hidden rounded-lg border bg-white transition hover:border-black/40 dark:bg-neutral-900/40 dark:hover:border-white/40 ${
        imported ? "border-dashed border-amber-500" : "border-black/10 dark:border-white/15"
      }`}
    >
      {site.boardId ? (
        <BoardImage boardId={site.boardId} className="h-full w-full object-contain" />
      ) : (
        <span className="text-xs text-neutral-500 dark:text-neutral-400">(no map)</span>
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 text-center text-xs text-white">
        {site.zoneType ?? "(hidden)"}
        {imported && " · imported"}
      </span>
    </div>
  );
}

// All fifteen sites' maps at once, front line at the bottom like the lineup grid.
export function GuildWarMapGrid({ battlefield, importedPositions, onSelectSite }: GuildWarMapGridProps) {
  const rows = battlefield.map((sites, row) => ({ sites, row })).reverse();

  return (
    <div className="flex flex-col gap-2">
      {rows.map(({ sites, row }) => (
        <div key={row} className="grid grid-cols-3 gap-2">
          {sites.map((site, column) => (
            <MapCell
              key={site.zoneId}
              site={site}
              imported={importedPositions.has(positionKey(row, column))}
              onSelect={() => onSelectSite(row, column)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
