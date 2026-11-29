import type { ReactNode } from 'react';
import { DatabaseIcon, FileIcon, SettingsIcon, AgentModeIcon } from './icons';
import { activityIconClass as act } from '../lib/activityRail';
import { Tooltip } from './ui/Tooltip';
import type { AppMode } from '../lib/ui';

interface ActivityBarProps {
  onToggleExplorer: () => void;
  isExplorerVisible: boolean;
  mode: AppMode;
  onSetMode: (mode: AppMode) => void;
  onOpenSettings: () => void;
}

function RailButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label} side="right">
      <button type="button" aria-label={label} aria-pressed={active} className={`${act(active)} relative`} onClick={onClick}>
        {children}
      </button>
    </Tooltip>
  );
}

// The left icon rail. The top pair swaps the whole workspace (SQL editor vs
// notebooks); the database button toggles the connections list in either.
function ActivityBar({ onToggleExplorer, isExplorerVisible, mode, onSetMode, onOpenSettings }: ActivityBarProps) {
  return (
    <nav aria-label="Workspace" className="flex h-full flex-col items-center gap-1 border-r border-border-sub bg-bg-elevated py-2">
      <RailButton label="SQL editor" active={mode === 'sql'} onClick={() => onSetMode('sql')}>
        <FileIcon />
      </RailButton>
      <RailButton label="Notebooks" active={mode === 'agent'} onClick={() => onSetMode('agent')}>
        <AgentModeIcon />
      </RailButton>
      <div className="my-1 h-px w-6 bg-border-sub" />
      <RailButton label={isExplorerVisible ? 'Hide databases' : 'Show databases'} active={isExplorerVisible} onClick={onToggleExplorer}>
        <DatabaseIcon />
      </RailButton>
      <div className="flex-1" />
      <RailButton label="Settings" active={false} onClick={onOpenSettings}>
        <SettingsIcon />
      </RailButton>
    </nav>
  );
}

export default ActivityBar;
