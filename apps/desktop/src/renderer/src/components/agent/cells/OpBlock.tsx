import { AGG_OPS, opDefinition, type AggregateSpec, type OpParam } from '../../../../../shared/opCatalog';
import type { DataframeRef } from '../../../lib/agentMode';
import { CloseIcon } from '../../icons';
import { IconButton } from '../../ui/Button';

// One component renders every Polars and chart operation, driven entirely by
// the catalog in shared/opCatalog.ts.
//
// Two things it has to do at once. It has to *show* the API call in terms a
// person recognises — "Polars · left join", `orders ⋈ customers`, on
// customer_id — rather than the tool's internal name and a blob of JSON. And
// it has to let the user *change* it: pick a different frame, a different
// join key, a different aggregate, and re-run, the way you'd rewire blocks
// in Scratch rather than editing a function call.
//
// Because both come off the catalog, adding a Polars operation is one
// catalog entry plus one case in applyDerive — there is no new React to
// write, and no way for a new operation to render inconsistently with the
// existing ones.
interface OpBlockProps {
  toolName: string;
  input: Record<string, unknown>;
  // Frames currently in scope, which is what the frame and column dropdowns
  // offer. Empty after a reload until Run all rebuilds them — the controls
  // then show the stored value as the only option, so an unrunnable book
  // still reads correctly.
  frames: DataframeRef[];
  // Absent for an agent-authored cell in a book that can't be edited, which
  // makes every control read-only.
  onChange?: (key: string, value: unknown) => void;
  disabled?: boolean;
}

function OpBlock({ toolName, input, frames, onChange, disabled }: OpBlockProps) {
  const def = opDefinition(toolName);

  if (!def) {
    // A cell written by a build that had an operation this one doesn't. Show
    // the raw arguments rather than nothing — the user can still read what
    // was intended, and Run all will say it can't replay it.
    return (
      <div className="px-3.5 py-2.5 text-xs text-text-faint">
        Unknown operation <code className="font-mono">{toolName}</code>. This notebook was written by a newer version.
      </div>
    );
  }

  const readOnly = disabled || !onChange;

  // Columns come from whichever frame the param points at, so a join's `on`
  // offers the left frame's columns while a filter's `where` offers its own
  // frame's. Falls back to whatever is already stored so a reloaded book,
  // whose frames aren't rebuilt yet, still shows the right value.
  const columnsFor = (param: OpParam): string[] => {
    const frameName = param.columnsFrom ? String(input[param.columnsFrom] ?? '') : '';
    const frame = frames.find((f) => f.name === frameName);
    if (frame && frame.columns.length > 0) return frame.columns;
    const current = input[param.key];
    return Array.isArray(current) ? current.map(String) : current ? [String(current)] : [];
  };

  return (
    <div className="px-3.5 py-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
      {def.params.map((param) => (
        <Operand
          key={param.key}
          param={param}
          value={input[param.key]}
          frames={frames}
          columns={columnsFor(param)}
          readOnly={readOnly}
          onChange={(v) => onChange?.(param.key, v)}
        />
      ))}
    </div>
  );
}

const chip =
  'font-mono text-xs bg-bg-inset border border-border-sub rounded px-1.5 py-1 text-text ' +
  'focus:outline-none focus:border-accent-dim';
const chipEditable = `${chip} cursor-pointer hover:border-accent-dim`;

interface OperandProps {
  param: OpParam;
  value: unknown;
  frames: DataframeRef[];
  columns: string[];
  readOnly: boolean;
  onChange: (value: unknown) => void;
}

function Operand({ param, value, frames, columns, readOnly, onChange }: OperandProps) {
  const label = param.label ? (
    <span className="text-xs text-text-faint">{param.label}</span>
  ) : null;

  // A required operand nobody has filled in yet. Marked rather than left
  // blank so a half-built block says which part is missing.
  const missing = param.required && (value === undefined || value === null || String(value).length === 0);

  const wrap = (control: React.ReactNode) => (
    <span className={`inline-flex items-baseline gap-1.5 ${missing ? 'opacity-100' : ''}`}>
      {label}
      {control}
    </span>
  );

  if (readOnly || param.control === 'readonly') {
    const shown = Array.isArray(value) ? value.map(String).join(', ') : value === undefined ? '—' : String(value);
    return wrap(
      <span className={`${chip} ${missing ? 'border-warn/60 text-warn' : ''}`}>
        {param.control === 'aggregates' ? describeAggregates(value) : shown}
      </span>,
    );
  }

  switch (param.control) {
    case 'frame':
      return wrap(
        <select
          className={`${chipEditable} ${missing ? 'border-warn/60' : ''}`}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">—</option>
          {/* The stored frame may no longer be in scope (nothing has been
              re-run since a reload). Keep it as an option so selecting it
              isn't the one thing the dropdown can't express. */}
          {optionsIncluding(frames.map((f) => f.name), value).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>,
      );

    case 'column':
      return wrap(
        <select
          className={`${chipEditable} ${missing ? 'border-warn/60' : ''}`}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">—</option>
          {optionsIncluding(columns, value).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>,
      );

    case 'columns':
      return wrap(<ColumnsControl value={value} columns={columns} missing={missing} onChange={onChange} />);

    case 'enum':
      return wrap(
        <select
          className={chipEditable}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        >
          {optionsIncluding([...(param.options ?? [])], value).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>,
      );

    case 'boolean':
      return wrap(
        <input
          type="checkbox"
          className="accent-[var(--color-accent)] cursor-pointer"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
        />,
      );

    case 'number':
      return wrap(
        <input
          type="number"
          className={`${chip} w-16`}
          value={value === undefined || value === null ? '' : String(value)}
          placeholder={param.placeholder}
          // '' clears the operand rather than storing NaN — an optional
          // number the user emptied should be absent, not zero.
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        />,
      );

    case 'aggregates':
      return wrap(<AggregatesControl value={value} columns={columns} onChange={onChange} />);

    case 'text':
    default:
      return wrap(
        <input
          type="text"
          className={`${chip} w-28 ${missing ? 'border-warn/60' : ''}`}
          value={value === undefined || value === null ? '' : String(value)}
          placeholder={param.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />,
      );
  }
}

// Multi-select over a frame's columns, rendered as toggle chips rather than
// a <select multiple> — order matters for derive_select's `columns` and a
// native multi-select gives no control over it.
function ColumnsControl({
  value,
  columns,
  missing,
  onChange,
}: {
  value: unknown;
  columns: string[];
  missing: boolean;
  onChange: (v: unknown) => void;
}) {
  const selected = Array.isArray(value) ? value.map(String) : [];
  const toggle = (c: string): void =>
    onChange(selected.includes(c) ? selected.filter((s) => s !== c) : [...selected, c]);

  if (columns.length === 0) {
    return <span className={`${chip} ${missing ? 'border-warn/60 text-warn' : ''}`}>—</span>;
  }

  return (
    <span className="inline-flex flex-wrap gap-1">
      {optionsIncluding(columns, undefined, selected).map((c) => (
        <button
          key={c}
          type="button"
          className={`font-mono text-xs rounded px-1.5 py-1 border cursor-pointer ${
            selected.includes(c)
              ? 'bg-accent/14 text-accent border-accent-dim'
              : 'bg-bg-inset text-text-dim border-border-sub hover:border-accent-dim'
          }`}
          onClick={() => toggle(c)}
        >
          {c}
        </button>
      ))}
    </span>
  );
}

// derive_group_agg's `aggregates`: a list of {column, op}. The one operand
// with enough structure to need its own control rather than a single input.
function AggregatesControl({
  value,
  columns,
  onChange,
}: {
  value: unknown;
  columns: string[];
  onChange: (v: unknown) => void;
}) {
  const aggs: AggregateSpec[] = Array.isArray(value) ? (value as AggregateSpec[]) : [];

  const patch = (i: number, next: Partial<AggregateSpec>): void =>
    onChange(aggs.map((a, j) => (i === j ? { ...a, ...next } : a)));

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {aggs.map((agg, i) => (
        <span key={i} className="inline-flex items-center gap-1 bg-bg-inset border border-border-sub rounded px-1 py-0.5">
          <select
            className="font-mono text-xs bg-transparent text-text cursor-pointer focus:outline-none"
            value={agg.op}
            onChange={(e) => patch(i, { op: e.target.value as AggregateSpec['op'] })}
          >
            {AGG_OPS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          <select
            className="font-mono text-xs bg-transparent text-text cursor-pointer focus:outline-none"
            value={agg.column}
            onChange={(e) => patch(i, { column: e.target.value })}
          >
            {optionsIncluding(columns, agg.column).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <IconButton
            size="sm"
            label="Remove this aggregate"
            icon={<CloseIcon className="ico-sm" />}
            className="w-5! h-5! hover:text-err!"
            onClick={() => onChange(aggs.filter((_, j) => j !== i))}
          />
        </span>
      ))}
      <button
        type="button"
        className="text-xs text-text-faint hover:text-text-dim cursor-pointer bg-transparent border border-dashed border-border rounded px-1.5 py-1"
        onClick={() => onChange([...aggs, { column: columns[0] ?? '', op: 'count' }])}
      >
        + Aggregate
      </button>
    </span>
  );
}

function describeAggregates(value: unknown): string {
  if (!Array.isArray(value)) return '—';
  return (value as AggregateSpec[]).map((a) => `${a.op}(${a.column})`).join(', ') || '—';
}

/**
 * The option list, guaranteed to contain whatever is already selected.
 *
 * A stored value that isn't in the live list — a frame not yet rebuilt after
 * a reload, a column from a since-changed frame — would otherwise make the
 * <select> silently show something other than what the cell holds.
 */
function optionsIncluding(options: string[], ...also: unknown[]): string[] {
  const extra = also
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .filter((v) => !options.includes(v));
  return [...options, ...extra];
}

export default OpBlock;
