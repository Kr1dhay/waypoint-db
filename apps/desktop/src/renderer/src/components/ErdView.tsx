import { useEffect, useMemo, useRef, useState } from 'react';
import type { SchemaSnapshot, TableMeta } from '../lib/types';
import { MinusIcon, PlusIcon, RefreshIcon } from './icons';
import { IconButton } from './ui/Button';

interface ErdViewProps {
  schema: SchemaSnapshot;
  focusedTable: string | null;
}

const CARD_W = 196;
const HEADER_H = 32;
const ROW_H = 27;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.15;

const cardHeight = (tbl: TableMeta) => HEADER_H + tbl.columns.length * ROW_H;

const CARD_GAP = 40;

function layout(tables: TableMeta[]): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = {};
  // Two alternating columns; each column stacks by the actual card height
  // (which varies with column count) so tall cards never overlap the next.
  const colY = [40, 40];
  tables.forEach((tbl, i) => {
    const col = i % 2;
    pos[tbl.name] = { x: 40 + col * 300, y: colY[col] };
    colY[col] += cardHeight(tbl) + CARD_GAP;
  });
  return pos;
}

function ErdView({ schema, focusedTable }: ErdViewProps) {
  // None of this depends on pan/zoom, but without memoizing it it reran on
  // every render — including every mousemove while drag-panning and every
  // wheel tick while zooming, since pan/zoom live in this component's own
  // state. For a diagram with many tables/columns that's real, avoidable
  // work on every frame of a drag.
  const { tables, pos, worldWidth, worldHeight, connectors } = useMemo(() => {
    // With a table focused, only show it and the tables it's directly
    // linked to via a PK/FK relationship (either direction) — otherwise
    // large schemas bury the relevant subgraph in unrelated tables.
    let tables = schema.tables;
    if (focusedTable) {
      const linked = new Set<string>([focusedTable]);
      schema.tables.forEach((tbl) => {
        tbl.columns.forEach((col) => {
          if (!col.isForeignKey || !col.references) return;
          if (tbl.name === focusedTable) linked.add(col.references.table);
          if (col.references.table === focusedTable) linked.add(tbl.name);
        });
      });
      tables = schema.tables.filter((t) => linked.has(t.name));
    }

    const pos = layout(tables);
    // Explicit bounds for the transformed layer — needed because it's an
    // absolutely-positioned + `transform: scale()`'d wrapper with no other
    // sizing cue, so the SVG underneath it can't shrink-to-fit reliably.
    const worldWidth = Math.max(400, ...tables.map((t) => pos[t.name].x + CARD_W)) + 40;
    const worldHeight = Math.max(300, ...tables.map((t) => pos[t.name].y + cardHeight(t))) + 40;

    const connectors: string[] = [];
    tables.forEach((tbl) => {
      tbl.columns.forEach((col, ci) => {
        if (!col.isForeignKey || !col.references) return;
        const src = pos[tbl.name];
        const tgt = pos[col.references.table];
        if (!src || !tgt) return;

        const targetRight = tgt.x >= src.x;
        const sx = src.x + (targetRight ? CARD_W : 0);
        const sy = src.y + HEADER_H + ci * ROW_H + ROW_H / 2;
        const tx = tgt.x + (targetRight ? 0 : CARD_W);
        const ty = tgt.y + HEADER_H / 2;
        const mx = (sx + tx) / 2;
        connectors.push(`M${sx} ${sy} C ${mx} ${sy}, ${mx} ${ty}, ${tx} ${ty}`);
      });
    });

    return { tables, pos, worldWidth, worldHeight, connectors };
  }, [schema.tables, focusedTable]);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const panStartRef = useRef<{ mouseX: number; mouseY: number; panX: number; panY: number } | null>(null);

  // Drag-to-pan: only when the mousedown lands on the canvas background
  // itself (not a table card), so dragging a card never fights panning.
  useEffect(() => {
    if (!panning) return;
    const handleMouseMove = (event: MouseEvent) => {
      const start = panStartRef.current;
      if (!start) return;
      setPan({ x: start.panX + (event.clientX - start.mouseX), y: start.panY + (event.clientY - start.mouseY) });
    };
    const handleMouseUp = () => setPanning(false);

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [panning]);

  // Zoom around a fixed screen point (the cursor, or the canvas center for
  // the toolbar buttons) so the diagram under that point doesn't jump.
  const zoomAround = (factor: number, center: { x: number; y: number }) => {
    setZoom((z) => {
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * factor));
      setPan((p) => ({
        x: center.x - ((center.x - p.x) / z) * nextZoom,
        y: center.y - ((center.y - p.y) / z) * nextZoom,
      }));
      return nextZoom;
    });
  };

  const canvasCenter = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 0, y: 0 };
  };

  const handleWheel = (event: React.WheelEvent) => {
    event.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    const center = rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : canvasCenter();
    zoomAround(event.deltaY < 0 ? 1 + ZOOM_STEP : 1 / (1 + ZOOM_STEP), center);
  };

  const handleMouseDown = (event: React.MouseEvent) => {
    // The transformed layer is a full-bounds div (so the SVG can size
    // deterministically), so it covers the empty gaps between cards too —
    // panning should start there, just not when a card itself was clicked.
    if (event.button !== 0 || (event.target as HTMLElement).closest('[data-erd-card]')) return;
    panStartRef.current = { mouseX: event.clientX, mouseY: event.clientY, panX: pan.x, panY: pan.y };
    setPanning(true);
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  return (
    <div
      ref={canvasRef}
      className={`erd-canvas ${panning ? 'cursor-grabbing' : 'cursor-grab'}`}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
    >
      <div className="absolute top-3 left-3.5 micro pointer-events-none">
        Schema diagram · derived from information_schema
      </div>

      <div className="absolute bottom-3 right-3.5 flex items-center gap-1 bg-bg-elevated border border-border rounded-md p-1 z-10">
        <IconButton
          size="sm"
          label="Zoom out"
          icon={<MinusIcon className="ico-sm" />}
          onClick={() => zoomAround(1 / (1 + ZOOM_STEP), canvasCenter())}
        />
        <span className="tabular text-xs text-text-dim w-10 text-center select-none" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <IconButton
          size="sm"
          label="Zoom in"
          icon={<PlusIcon className="ico-sm" />}
          onClick={() => zoomAround(1 + ZOOM_STEP, canvasCenter())}
        />
        <IconButton size="sm" label="Reset view" icon={<RefreshIcon className="ico-sm" />} onClick={resetView} />
      </div>

      <div
        className="absolute top-0 left-0"
        style={{
          width: worldWidth,
          height: worldHeight,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
        }}
      >
        <svg data-erd-connectors className="absolute inset-0 pointer-events-none" width={worldWidth} height={worldHeight}>
          {connectors.map((d, i) => (
            <path key={i} d={d} className="stroke-accent-dim" strokeWidth={1.5} fill="none" />
          ))}
        </svg>

        {tables.map((tbl) => {
          const p = pos[tbl.name];
          const focused = tbl.name === focusedTable;
          return (
            <div
              key={tbl.name}
              data-erd-card
              className={`absolute w-[196px] bg-bg-elevated border rounded-md overflow-hidden font-mono
                ${focused
                  ? 'border-accent shadow-[var(--shadow-card),0_0_0_1px_var(--color-accent-dim)]'
                  : 'border-border shadow-card'
                }`}
              style={{ left: p.x, top: p.y }}
            >
              <h4 className="m-0 py-2 px-3 text-xs font-semibold bg-surface border-b border-border-sub flex items-center gap-2">
                {focused && <span className="w-2 h-2 rounded-full shrink-0 bg-accent" />}
                {tbl.name}
              </h4>
              {tbl.columns.map((col) => (
                <div
                  key={col.name}
                  className="flex items-center gap-2 px-3 py-1 text-xs text-text-dim border-b border-border-sub last:border-b-0"
                >
                  {col.isPrimaryKey && (
                    <span className="text-xs font-semibold px-1 rounded tracking-[.04em] text-warn border border-warn/40">
                      PK
                    </span>
                  )}
                  {col.isForeignKey && (
                    <span className="text-xs font-semibold px-1 rounded tracking-[.04em] text-accent border border-accent/40">
                      FK
                    </span>
                  )}
                  <span className="text-text">{col.name}</span>
                  <span className="ml-auto text-text-faint text-xs">{col.dataType}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default ErdView;
