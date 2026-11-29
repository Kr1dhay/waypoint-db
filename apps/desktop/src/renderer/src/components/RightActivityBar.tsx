import { SparkleIcon } from './icons';
import { activityIconClass as act } from '../lib/activityRail';

interface RightActivityBarProps {
  onToggleAgentPanel: () => void;
  isAgentVisible: boolean;
}

function RightActivityBar({ onToggleAgentPanel, isAgentVisible }: RightActivityBarProps) {
  return (
    <div className="w-12 shrink-0 bg-bg-elevated border-l border-border-sub flex flex-col items-center justify-start px-1.5 py-2">
      <button className={act(isAgentVisible)} title="AI Agent" aria-label="AI Agent" onClick={onToggleAgentPanel}>
        <SparkleIcon className="ico" />
      </button>
    </div>
  );
}

export default RightActivityBar;
