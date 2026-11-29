import { hybrid } from "@/content/product";

const accent = ["bg-ink", "bg-keyword", "bg-string"] as const;

/**
 * The process-boundary diagram, drawn rather than dropped in as an image — the wireframe
 * marks this slot "architecture diagram" and there is no asset for it.
 *
 * It reflects the real split in the desktop client: privileged main process, an explicit
 * bridge with a fixed channel list, and a sandboxed renderer that can reach neither the
 * database nor the model key directly.
 */
export function ArchitectureDiagram() {
  return (
    <figure className="m-0 rounded-panel border border-ink/8 bg-raised p-6 md:p-8">
      <figcaption className="micro mb-6 text-[11px] text-faint">
        {hybrid.diagram.caption}
      </figcaption>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-stretch">
        {hybrid.diagram.columns.map((column, index) => (
          <div key={column.title} className="contents">
            <div className="min-w-0 flex-1 rounded-window border border-ink/10 bg-canvas p-4">
              <div className="mb-1 flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`block size-2 shrink-0 rounded-[2px] ${accent[index]}`}
                />
                <h3 className="text-[14px] font-medium">{column.title}</h3>
              </div>
              <p className="micro mb-3.5 text-[10px] text-faint">{column.note}</p>
              <ul className="flex list-none flex-col gap-1.5">
                {column.items.map((item) => (
                  <li
                    key={item}
                    className="font-mono text-[11.5px] leading-[1.5] text-muted"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {index < hybrid.diagram.columns.length - 1 ? (
              <div
                aria-hidden="true"
                className="flex shrink-0 items-center justify-center py-1 text-faint lg:px-1 lg:py-0"
              >
                <span className="lg:hidden">↓</span>
                <span className="hidden lg:inline">→</span>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <p className="mt-6 border-t border-ink/8 pt-4 font-mono text-[11.5px] leading-[1.6] text-faint">
        Credentials and the model key never cross to the right of the bridge.
      </p>
    </figure>
  );
}
