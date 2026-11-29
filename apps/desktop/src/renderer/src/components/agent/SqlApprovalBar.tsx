// The approval gate for SQL the AI proposed. Nothing that could change data
// reaches the database until the user clicks Run here. Shared by notebook SQL
// cells and the SQL editor's chat proposals, so both read the same.
import { CheckIcon, CloseIcon, ShieldAlertIcon, VerifiedIcon } from '../icons';
import { Button } from '../ui/Button';

interface SqlApprovalBarProps {
  readOnly: boolean;
  // Why this needs approval (e.g. "Contains DELETE…"). Optional.
  reason?: string;
  // Edited SQL differs from what the AI proposed.
  edited?: boolean;
  approveLabel?: string;
  onApprove: () => void;
  // Absent when there's nobody to decline to (outside an AI turn).
  onReject?: () => void;
  busy?: boolean;
}

function SqlApprovalBar({
  readOnly,
  reason,
  edited,
  approveLabel = 'Run',
  onApprove,
  onReject,
  busy,
}: SqlApprovalBarProps) {
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2 border-t ${
        readOnly ? 'border-border-sub bg-bg' : 'border-warn/30 bg-warn/6'
      }`}
    >
      <span className={`flex items-center gap-1.5 text-xs font-medium ${readOnly ? 'text-ok' : 'text-warn'}`}>
        {readOnly ? <VerifiedIcon className="ico-sm" /> : <ShieldAlertIcon className="ico-sm" />}
        {readOnly ? 'Read-only' : 'May change data'}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-text-faint" title={reason}>
        {edited ? 'You edited this query. ' : ''}
        {reason || 'Review the query, then run it.'}
      </span>
      <div className="flex shrink-0 gap-1.5">
        {onReject && (
          <Button size="sm" variant="ghost" icon={<CloseIcon className="ico-sm" />} onClick={onReject}>
            Decline
          </Button>
        )}
        <Button
          size="sm"
          variant={readOnly ? 'primary' : 'danger'}
          icon={<CheckIcon className="ico-sm" />}
          loading={busy}
          onClick={onApprove}
        >
          {approveLabel}
        </Button>
      </div>
    </div>
  );
}

export default SqlApprovalBar;
