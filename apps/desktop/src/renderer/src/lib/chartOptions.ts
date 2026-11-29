// Builds an ECharts `option` object from the tool/language-agnostic
// ChartSpec (src/shared/agent-types.ts). Nothing in ChartSpec encodes
// styling — color comes entirely from the registered theme
// (echartsTheme.ts) — so this function only decides layout/series shape.
//
// `chartType` stays a closed union deliberately (see agent-types.ts):
// the `default` branch below throws on a `never`, so adding a 6th chart
// type without a matching case here is a compile error, not a silent
// runtime fallthrough.
import type { EChartsOption } from 'echarts';
import type { ChartSpec } from '../../../shared/agent-types';

function baseLayout(spec: ChartSpec): EChartsOption {
  return {
    title: { text: spec.title, left: 'center', textStyle: { fontSize: 13, fontWeight: 500 } },
    legend: spec.series.length > 1 ? { top: 28, textStyle: { fontSize: 11 } } : undefined,
    grid: { left: 48, right: 20, top: spec.series.length > 1 ? 60 : 40, bottom: 32 },
  };
}

// Line/bar/histogram all pivot ChartSpec's per-series {x,y} points onto a
// shared axis. For a categorical x-axis this takes the *union* of every
// series' x values (in first-seen order), not just the first series' — two
// series don't necessarily share the same categories in the same order
// (e.g. one region missing a year another has), so aligning against only
// one series' domain would silently misplace the others' bars/points.
function buildAxisSeries(spec: ChartSpec, seriesType: 'line' | 'bar'): EChartsOption {
  const isCategorical = typeof spec.series[0]?.data[0]?.x === 'string';

  if (isCategorical) {
    const xValues: (string | number)[] = [];
    const seen = new Set<string | number>();
    for (const s of spec.series) {
      for (const p of s.data) {
        if (!seen.has(p.x)) {
          seen.add(p.x);
          xValues.push(p.x);
        }
      }
    }
    return {
      ...baseLayout(spec),
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', name: spec.xLabel, nameLocation: 'middle', nameGap: 28, data: xValues },
      yAxis: { type: 'value', name: spec.yLabel, nameLocation: 'middle', nameGap: 36 },
      series: spec.series.map((s) => {
        const byX = new Map(s.data.map((p) => [p.x, p.y]));
        return {
          name: s.name,
          type: seriesType,
          data: xValues.map((x) => byX.get(x) ?? null),
          ...(seriesType === 'line' ? { lineStyle: { width: 2 }, symbolSize: 6 } : { barGap: '20%' }),
        };
      }),
    };
  }

  // Numeric x (e.g. a line plotted against a raw numeric column).
  return {
    ...baseLayout(spec),
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'value', name: spec.xLabel, nameLocation: 'middle', nameGap: 28 },
    yAxis: { type: 'value', name: spec.yLabel, nameLocation: 'middle', nameGap: 36 },
    series: spec.series.map((s) => ({
      name: s.name,
      type: seriesType,
      data: s.data.map((p) => [p.x, p.y]),
      ...(seriesType === 'line' ? { lineStyle: { width: 2 }, symbolSize: 6 } : {}),
    })),
  };
}

function buildScatter(spec: ChartSpec): EChartsOption {
  return {
    ...baseLayout(spec),
    tooltip: { trigger: 'item' },
    xAxis: { type: 'value', name: spec.xLabel, nameLocation: 'middle', nameGap: 28 },
    yAxis: { type: 'value', name: spec.yLabel, nameLocation: 'middle', nameGap: 36 },
    series: spec.series.map((s) => ({
      name: s.name,
      type: 'scatter',
      symbolSize: 8,
      data: s.data.map((p) => [p.x, p.y]),
    })),
  };
}

function buildPie(spec: ChartSpec): EChartsOption {
  const series = spec.series[0];
  return {
    title: { text: spec.title, left: 'center', textStyle: { fontSize: 13, fontWeight: 500 } },
    tooltip: { trigger: 'item' },
    legend: { bottom: 0, textStyle: { fontSize: 11 } },
    series: [
      {
        name: series?.name,
        type: 'pie',
        radius: ['35%', '65%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: 'transparent', borderWidth: 2 },
        data: (series?.data ?? []).map((p) => ({ name: String(p.x), value: p.y })),
      },
    ],
  };
}

export function buildEChartsOption(spec: ChartSpec): EChartsOption {
  switch (spec.chartType) {
    case 'line':
      return buildAxisSeries(spec, 'line');
    case 'bar':
    case 'histogram':
      return buildAxisSeries(spec, 'bar');
    case 'scatter':
      return buildScatter(spec);
    case 'pie':
      return buildPie(spec);
    default: {
      const exhaustive: never = spec.chartType;
      throw new Error(`Unknown chart type: ${exhaustive}`);
    }
  }
}
