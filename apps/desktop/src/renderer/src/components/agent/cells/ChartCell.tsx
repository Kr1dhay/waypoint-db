import { useMemo, useRef, useState } from 'react';
// The `core` build takes a pre-registered `echarts` instance as a prop
// instead of doing its own `import * as echarts from 'echarts'` internally
// — see echartsTheme.ts's comment for why that matters for bundle size.
import ReactECharts from 'echarts-for-react/esm/core';
import CellShell, { CellStatus } from './CellShell';
import { Button, IconButton } from '../../ui/Button';
import OpBlock from './OpBlock';
import { CopyIcon, ImageIcon, PlayIcon, TableViewIcon } from '../../icons';
import { isOpComplete, opLabel } from '../../../../../shared/opCatalog';
import { buildEChartsOption } from '../../../lib/chartOptions';
import { chartTheme, echarts } from '../../../lib/echartsTheme';
import { useResolvedDark } from '../../../lib/useTheme';
import { useChartCopyActions } from '../../../lib/useChartCopyActions';
import type { ChartCell as ChartCellType, DataframeRef } from '../../../lib/agentMode';
import type { ChartType } from '../../../../../shared/agent-types';

// The cell header says what kind of chart this is, not which internal tool
// drew it — chartType (from the ChartSpec itself, the same driver-agnostic
// source ChartCard in AgentPanel.tsx reads) is the reliable source for that,
// not toolName.
const CHART_TYPE_LABEL: Record<ChartType, string> = {
  line: 'Line chart',
  bar: 'Bar chart',
  scatter: 'Scatter plot',
  histogram: 'Histogram',
  pie: 'Pie chart',
};

// Same rendering path as normal mode's ChartCard (AgentPanel.tsx): a
// driver-agnostic ChartSpec through buildEChartsOption, with all colour coming
// from the registered theme. Nothing here knows which chart tool produced it.
// The copy/view-data controls mirror ChartCard exactly, via the shared
// useChartCopyActions hook — book mode shouldn't lose functionality normal
// chat has.
interface ChartCellProps {
  cell: ChartCellType;
  index: number;
  frames: DataframeRef[];
  onChangeInput: (key: string, value: unknown) => void;
  onRun: () => void;
  onDelete: () => void;
  busy: boolean;
}

function ChartCell({ cell, index, frames, onChangeInput, onRun, onDelete, busy }: ChartCellProps) {
  const chartRef = useRef<InstanceType<typeof ReactECharts> | null>(null);
  const chartThemeName = chartTheme(useResolvedDark()).name;
  const [showTable, setShowTable] = useState(false);
  // Absent until a user-added block has been configured and run. Every hook
  // below still runs — an empty spec keeps the hook order stable, which
  // conditionally returning before them would not.
  const chart = cell.chart;
  const { copyStatus, copyImage, copyData } = useChartCopyActions(chart ?? EMPTY_SPEC, chartRef);
  const option = useMemo(() => buildEChartsOption(chart ?? EMPTY_SPEC), [chart]);
  const complete = isOpComplete(cell.toolName, cell.input);

  return (
    <CellShell
      index={index}
      kind="chart"
      // The spec is the reliable source for what was actually drawn; the
      // catalog label covers a block that hasn't been run yet and so has no
      // spec to read.
      kindLabel={chart ? CHART_TYPE_LABEL[chart.chartType] : opLabel(cell.toolName, cell.input)}
      by={cell.author}
      stale={cell.stale}
      onDelete={onDelete}
      status={cell.status === 'ok' ? undefined : <CellStatus state={cell.status} />}
      actions={
        <Button
          size="sm"
          variant="ghost"
          icon={<PlayIcon className="ico-sm" />}
          title={complete ? 'Redraw this chart from its frame' : 'Fill in every required field first'}
          disabled={!complete || busy}
          onClick={onRun}
        >
          Run
        </Button>
      }
    >
      <OpBlock
        toolName={cell.toolName}
        input={cell.input}
        frames={frames}
        onChange={onChangeInput}
        disabled={busy || cell.status === 'running'}
      />

      {cell.status === 'error' && cell.error && (
        <div className="px-3.5 pb-2 text-xs text-err">{cell.error}</div>
      )}

      {!chart ? (
        <div className="px-3.5 py-3 text-xs text-text-faint bg-bg-inset">
          {complete ? 'Click Run to draw this chart.' : 'Pick a frame and columns, then run.'}
        </div>
      ) : showTable ? (
        <div className="max-h-60 overflow-auto px-3.5 py-2 font-mono text-2xs leading-snug text-text-dim bg-bg-inset">
          {chart.series.map((s) => (
            <div key={s.name} className="mb-2 last:mb-0">
              {chart.series.length > 1 && <div className="text-text-faint mb-0.5">{s.name}</div>}
              {s.data.map((p, i) => (
                <div key={i} className="flex gap-3">
                  <span className="text-text-faint">{p.x}</span>
                  <span>{p.y}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="px-2 pt-2 bg-bg-inset">
          <ReactECharts
            ref={chartRef}
            echarts={echarts}
            option={option}
            theme={chartThemeName}
            style={{ height: 220, width: '100%' }}
            opts={{ renderer: 'canvas' }}
            notMerge
          />
        </div>
      )}
      <div className="flex items-center gap-2 px-3.5 py-1.5 text-xs text-text-faint bg-bg-inset">
        <span className="truncate">{cell.caption}</span>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          {/* Which frame this was drawn from — without it a chart is the one
              cell kind you can't trace back to its data. */}
          {cell.sourceFrame && <span className="shrink-0">from {cell.sourceFrame}</span>}
          <div className="flex items-center gap-0.5">
            <IconButton
              size="sm"
              label={showTable ? 'Show chart' : 'Show data'}
              icon={<TableViewIcon className="ico-sm" />}
              onClick={() => setShowTable((v) => !v)}
            />
            <IconButton size="sm" label="Copy image" icon={<ImageIcon className="ico-sm" />} onClick={copyImage} />
            <IconButton size="sm" label="Copy data" icon={<CopyIcon className="ico-sm" />} onClick={copyData} />
          </div>
          {copyStatus === 'copied' && <span className="text-ok">Copied</span>}
        </div>
      </div>
    </CellShell>
  );
}

// A placeholder spec for a block that hasn't been run. Lets the copy hook
// and the option builder keep running unconditionally — React requires the
// same hooks in the same order on every render, so an early return above
// them would be a bug the first time a block went from idle to drawn.
const EMPTY_SPEC = {
  chartType: 'bar' as const,
  title: '',
  xLabel: '',
  yLabel: '',
  series: [],
};

export default ChartCell;
