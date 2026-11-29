// The window's title bar. The native frame is hidden (see titleBarStyle in
// src/main/index.ts): on macOS the real traffic lights sit inset at the left,
// on Windows/Linux the native caption buttons overlay the right. This bar is
// a drag region; interactive children opt out with .no-drag.
import { PanelLeftIcon, PanelBottomIcon, PanelRightIcon, SearchIcon } from './icons';
import { IconButton } from './ui/Button';
import { IS_MAC, Kbd } from './ui/Kbd';
import type { AppMode } from '../lib/ui';
import logoUrl from '../assets/logo.png';

interface TitleBarProps {
  database: string;
  location: string;
  showLeft: boolean;
  showPanel: boolean;
  showRight: boolean;
  onToggleLeft: () => void;
  onTogglePanel: () => void;
  onToggleRight: () => void;
  onOpenPalette: () => void;
  mode: AppMode;
}

function TitleBar({
  database,
  location,
  showLeft,
  showPanel,
  showRight,
  onToggleLeft,
  onTogglePanel,
  onToggleRight,
  onOpenPalette,
  mode,
}: TitleBarProps) {
  return (
    <div
      className={`drag-region flex items-center gap-3 border-b border-border-sub bg-bg-elevated select-none
        ${IS_MAC ? 'pl-[84px] pr-2' : 'pl-3 pr-[148px]'}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {/* Decorative: the "Waypoint" label sits right next to it. */}
        <img src={logoUrl} alt="" className="h-4 w-4 shrink-0" draggable={false} />
        <span className="text-sm font-semibold">Waypoint</span>
        <span className="hidden min-w-0 truncate text-xs text-text-faint md:inline">
          {database} <span className="px-1 text-border">/</span> {location}
        </span>
      </div>

      <div className="flex flex-1 justify-center">
        <button
          type="button"
          className="no-drag flex h-6 w-full max-w-[360px] items-center gap-2 rounded-md border border-border-sub bg-bg-inset px-2.5 text-xs text-text-faint hover:border-border hover:text-text-dim cursor-pointer"
          onClick={onOpenPalette}
        >
          <SearchIcon className="ico-sm" />
          <span className="truncate">Search tables and commands</span>
          <span className="ml-auto">
            <Kbd>Mod+K</Kbd>
          </span>
        </button>
      </div>

      {mode === 'sql' ? (
        <div className="no-drag flex items-center gap-0.5">
          <IconButton size="sm" label="Toggle explorer" active={showLeft} icon={<PanelLeftIcon className="ico-sm" />} onClick={onToggleLeft} />
          <IconButton size="sm" label="Toggle results" active={showPanel} icon={<PanelBottomIcon className="ico-sm" />} onClick={onTogglePanel} />
          <IconButton size="sm" label="Toggle AI panel" active={showRight} icon={<PanelRightIcon className="ico-sm" />} onClick={onToggleRight} />
        </div>
      ) : (
        <div className="w-[84px]" />
      )}
    </div>
  );
}

export default TitleBar;
