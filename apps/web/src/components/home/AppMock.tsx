import type { ReactNode } from "react";
import { mock } from "@/content/home";

/** SQL keyword. */
const K = ({ children }: { children: ReactNode }) => (
  <span className="text-keyword">{children}</span>
);
/** SQL literal. */
const S = ({ children }: { children: ReactNode }) => (
  <span className="text-string">{children}</span>
);

function StatusDot({ status }: { status: "ok" | "warn" }) {
  return (
    <span
      aria-hidden="true"
      className={`block size-[7px] shrink-0 rounded-full ${
        status === "ok" ? "bg-ok" : "bg-warn"
      }`}
    />
  );
}

/**
 * The product mock: a warm gradient plinth with the app window bleeding off its bottom
 * edge. Static — the prototype does not animate it, and the handoff only permits animation
 * as an option, so there is nothing here to gate behind prefers-reduced-motion.
 *
 * Two traps the handoff calls out explicitly:
 *   1. "Every column needs `min-width:0; overflow:hidden`" — without it the fixed-width
 *      tables force horizontal overflow on the whole page.
 *   2. The SQL block needs its own `overflow-x-auto` so long lines scroll inside the card
 *      rather than stretching the grid column.
 *
 * The whole thing is decorative, so it is hidden from assistive tech; the surrounding copy
 * carries the meaning.
 */
export function AppMock() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto max-w-[1280px] overflow-hidden rounded-plinth bg-[linear-gradient(160deg,#e9e6dd_0%,#dcd9d2_45%,#cfd2cf_100%)] px-4 pt-8 sm:px-8 sm:pt-12 md:px-16 md:pt-16"
    >
      <div className="overflow-hidden rounded-t-window bg-raised text-left shadow-window">
        {/* Title bar */}
        <div className="flex items-center gap-3.5 border-b border-ink/7 bg-inset px-4 py-3">
          <div className="flex gap-1.5">
            <span className="block size-[11px] rounded-full bg-dot" />
            <span className="block size-[11px] rounded-full bg-dot" />
            <span className="block size-[11px] rounded-full bg-dot" />
          </div>
          <div className="flex-1 truncate text-center text-[13px] text-muted md:-ml-[60px]">
            {mock.windowTitle}
          </div>
        </div>

        {/* Body. Sidebar appears at lg; agent/results stack below mid. */}
        <div className="grid min-h-[520px] grid-cols-1 text-[13.5px] mid:grid-cols-2 lg:grid-cols-[250px_1fr_1fr]">
          {/* 1 — Sidebar */}
          <div className="hidden min-w-0 flex-col gap-2.5 overflow-hidden border-r border-ink/8 px-[18px] py-5 text-body lg:flex">
            <div className="text-[11px] uppercase tracking-[0.08em] text-faint">
              {mock.workspaces.label}
            </div>
            <div className="font-medium text-ink">{mock.workspaces.group}</div>
            {mock.workspaces.items.map((item) =>
              item.selected ? (
                <div
                  key={item.name}
                  className="truncate rounded-md bg-ink/6 px-3 py-[5px] text-ink"
                >
                  {item.name}
                </div>
              ) : (
                <div key={item.name} className="truncate pl-3 text-muted">
                  {item.name}
                </div>
              ),
            )}

            <div className="mt-4 text-[11px] uppercase tracking-[0.08em] text-faint">
              {mock.sources.label}
            </div>
            {mock.sources.items.map((source) => (
              <div
                key={source.name}
                className="flex items-center gap-2 truncate text-muted"
              >
                <StatusDot status={source.status} />
                {source.name}
              </div>
            ))}
          </div>

          {/* 2 — Agent */}
          <div className="flex min-w-0 flex-col gap-4 overflow-hidden border-b border-ink/8 p-[22px] mid:border-b-0 mid:border-r">
            <div className="text-[15px] font-medium">{mock.agent.title}</div>

            <div className="rounded-field border border-ink/7 bg-inset px-3.5 py-3 leading-[1.5] text-ink-2">
              {mock.agent.question}
            </div>

            <div className="flex flex-col gap-[9px] text-muted">
              {mock.agent.trace.map((line) => (
                <div key={line.verb}>
                  {line.verb} <span className="text-faint">{line.detail}</span>
                </div>
              ))}
            </div>

            <div className="leading-[1.6] text-ink-2">{mock.agent.reply}</div>

            <div className="overflow-hidden rounded-field border border-ink/10 bg-results">
              <div className="flex items-center gap-2 border-b border-ink/7 px-3 py-2 font-mono text-[11.5px] text-muted">
                <span className="block size-1.5 rounded-full bg-ok" />
                {mock.agent.planLabel}
              </div>
              <pre className="m-0 overflow-x-auto p-3.5 font-mono text-[12px] leading-[1.7] text-ink-2">
                <K>select</K> c.name, c.arr, <K>sum</K>(o.total) <K>as</K> lost{"\n"}
                <K>from</K> customers c{"\n"}
                <K>join</K> orders o <K>on</K> o.customer_id = c.id{"\n"}
                <K>join</K> shipments s <K>on</K> s.order_id = o.id{"\n"}
                <K>where</K> c.tier = <S>&apos;enterprise&apos;</S>
                {"\n"}
                {"  "}
                <K>and</K> s.delivered_at &gt; s.promised_at{"\n"}
                <K>group by</K> <S>1</S>, <S>2</S> <K>order by</K> lost <K>desc</K>;
              </pre>
            </div>
          </div>

          {/* 3 — Results */}
          <div className="flex min-w-0 flex-col gap-[18px] overflow-hidden bg-results p-[22px]">
            <div className="flex items-center justify-between text-[12.5px] text-muted">
              <span>{mock.results.meta}</span>
              <span>{mock.results.exportLabel}</span>
            </div>

            <div className="overflow-hidden rounded-field border border-ink/10 bg-raised text-[12.5px]">
              <div className="grid grid-cols-[1.5fr_1fr_1fr] gap-3 bg-inset px-3.5 py-2.5 font-mono text-[11.5px] text-muted">
                <span>{mock.results.columns[0]}</span>
                <span className="text-right">{mock.results.columns[1]}</span>
                <span className="text-right">{mock.results.columns[2]}</span>
              </div>
              {mock.results.rows.map((row) => (
                <div
                  key={row.name}
                  className="grid grid-cols-[1.5fr_1fr_1fr] gap-3 border-t border-ink/6 px-3.5 py-2.5"
                >
                  <span className="truncate">{row.name}</span>
                  <span className="text-right">{row.arr}</span>
                  <span className="text-right">{row.lost}</span>
                </div>
              ))}
            </div>

            <div className="rounded-field border border-ink/10 bg-raised p-4">
              <div className="mb-3.5 text-[12.5px] text-muted">
                {mock.results.chartTitle}
              </div>
              <div className="flex h-[110px] items-end gap-2.5">
                {mock.results.chart.map((bar) => (
                  <div
                    key={bar.label}
                    style={{ height: `${bar.height}%` }}
                    className={`flex-1 rounded-[3px] ${
                      bar.emphasis ? "bg-ink-2" : "bg-wire"
                    }`}
                  />
                ))}
              </div>
              <div className="mt-2 flex gap-2.5 font-mono text-[11px] text-faint">
                {mock.results.chart.map((bar) => (
                  <span key={bar.label} className="flex-1 text-center">
                    {bar.label}
                  </span>
                ))}
              </div>
            </div>

            <p className="text-[13px] leading-[1.6] text-muted">
              {mock.results.summaryBefore}
              <span className="text-ink">{mock.results.summaryHighlight}</span>
              {mock.results.summaryAfter}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
