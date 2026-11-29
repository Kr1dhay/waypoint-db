// The ECharts themes, one per app theme. Color is purely a render-time
// concern (ChartSpec never carries styling).
//
// ECharts themes can't read CSS custom properties, so the values below are
// literal copies of the tokens in app.css (--color-bg-inset, --color-text*,
// ...) — keep them in sync by hand if app.css's palette changes.
//
// The 4-color categorical set is the dark-mode slice of the dataviz skill's
// validated palette (blue/orange/aqua/magenta), checked with
// scripts/validate_palette.js against this app's actual dark surface
// (#15181e) — all 8 checks pass (lightness band, chroma floor, CVD
// separation, normal-vision floor, contrast). Beyond ~3 series in a chart
// where every pair can appear side by side (e.g. a multi-series scatter),
// the skill's all-pairs gate only clears for the first three slots — lean on
// direct labels/legend rather than color alone past that point.
//
// `echarts/core` + selective `use()` rather than a plain `import * as
// echarts from 'echarts'` — the full package pulls in every chart type,
// every component, and both renderers (tens of MB), most of which this app
// never draws. Only what chartOptions.ts's buildEChartsOption actually
// emits is registered below: line/bar/scatter/pie series, grid/tooltip/
// legend/title, and the canvas renderer (the only one `opts` ever requests
// — see AgentPanel.tsx/ChartCell.tsx's `opts={{ renderer: 'canvas' }}`).
// AgentPanel.tsx/ChartCell.tsx import `echarts-for-react`'s `core` build
// (not its default export, which does its own unconditional `import *`)
// and pass this registered instance in as their `echarts` prop.
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TitleComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export { echarts };

// Two themes, picked from the resolved app theme (see useChartTheme). ECharts
// can't read CSS variables, so values mirror the tokens in app.css.
const FONT = "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";

interface Palette {
  colors: string[];
  text: string;
  textDim: string;
  axis: string;
  grid: string;
  tooltipBg: string;
  tooltipBorder: string;
  // Solid background for copied PNGs (the live chart is transparent).
  surface: string;
}

const PALETTES: Record<'dark' | 'light', Palette> = {
  dark: {
    colors: ['#5b8df7', '#e0753f', '#2fb383', '#de6a96'],
    text: '#e6e8ec',
    textDim: '#a0a7b3',
    axis: '#2a2f39',
    grid: '#1e222a',
    tooltipBg: '#1c2028',
    tooltipBorder: '#2a2f39',
    surface: '#161920',
  },
  light: {
    colors: ['#2f62d1', '#c2531d', '#11805a', '#c03f72'],
    text: '#181b21',
    textDim: '#545b67',
    axis: '#dadde3',
    grid: '#eef0f3',
    tooltipBg: '#ffffff',
    tooltipBorder: '#dadde3',
    surface: '#ffffff',
  },
};

function register(name: string, p: Palette): void {
  echarts.registerTheme(name, {
    color: p.colors,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: FONT },
    title: { textStyle: { color: p.text, fontWeight: 600, fontSize: 13 }, subtextStyle: { color: p.textDim } },
    legend: { textStyle: { color: p.textDim } },
    categoryAxis: {
      axisLine: { lineStyle: { color: p.axis } },
      axisTick: { lineStyle: { color: p.axis } },
      axisLabel: { color: p.textDim },
      splitLine: { show: false },
    },
    valueAxis: {
      axisLine: { show: false },
      axisLabel: { color: p.textDim },
      splitLine: { lineStyle: { color: p.grid } },
    },
    tooltip: {
      backgroundColor: p.tooltipBg,
      borderColor: p.tooltipBorder,
      textStyle: { color: p.text, fontFamily: FONT },
    },
  });
}

register('waypoint-dark', PALETTES.dark);
register('waypoint-light', PALETTES.light);

export function chartTheme(dark: boolean): { name: string; surface: string } {
  return dark
    ? { name: 'waypoint-dark', surface: PALETTES.dark.surface }
    : { name: 'waypoint-light', surface: PALETTES.light.surface };
}
