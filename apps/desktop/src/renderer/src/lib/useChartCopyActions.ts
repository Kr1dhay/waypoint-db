import type { RefObject } from 'react';
import type ReactECharts from 'echarts-for-react/esm/core';
import type { ChartSpec } from '../../../shared/agent-types';
import { useCopyFlash } from './useCopyFlash';
import { chartTheme } from './echartsTheme';
import { useResolvedDark } from './useTheme';

// Copy-as-image and copy-as-data for a rendered ChartSpec — identical in
// normal chat (ChartCard, AgentPanel.tsx) and book mode (ChartCell.tsx),
// since both just render the same driver-agnostic ChartSpec through the
// same ECharts instance.
export function useChartCopyActions(
  chart: ChartSpec,
  chartRef: RefObject<InstanceType<typeof ReactECharts> | null>,
) {
  const { copyStatus, flash } = useCopyFlash();
  const { surface } = chartTheme(useResolvedDark());

  const copyImage = async (): Promise<void> => {
    const instance = chartRef.current?.getEchartsInstance();
    if (!instance) return;
    const dataUrl = instance.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: surface });
    await window.api.clipboard.writeImage(dataUrl);
    flash();
  };

  const copyData = async (): Promise<void> => {
    const rows = chart.series.flatMap((s) =>
      s.data.map((p) => ({ series: s.name, [chart.xLabel]: p.x, [chart.yLabel]: p.y })),
    );
    await navigator.clipboard.writeText(JSON.stringify(rows, null, 2));
    flash();
  };

  return { copyStatus, copyImage, copyData };
}
