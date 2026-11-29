// Renders AI and notebook markdown: headings, lists, tables, code, links.
// Raw HTML in the source is NOT rendered (react-markdown's default), so text
// from the model or a shared notebook can never inject markup or scripts.
// Links open in the OS browser via main's allowlisted openExternal.
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components: Components = {
  h1: ({ children }) => <h3 className="mt-3 mb-1.5 text-base font-semibold text-text first:mt-0">{children}</h3>,
  h2: ({ children }) => <h4 className="mt-3 mb-1.5 text-sm font-semibold text-text first:mt-0">{children}</h4>,
  h3: ({ children }) => <h5 className="mt-2.5 mb-1 text-sm font-semibold text-text first:mt-0">{children}</h5>,
  h4: ({ children }) => <h6 className="mt-2 mb-1 text-sm font-medium text-text first:mt-0">{children}</h6>,
  p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 pl-5 list-disc marker:text-text-faint">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 pl-5 list-decimal marker:text-text-faint">{children}</ol>,
  li: ({ children }) => <li className="my-0.5">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-text">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-border pl-3 text-text-dim">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-0 border-t border-border-sub" />,
  a: ({ href, children }) => (
    <a
      href={href}
      className="text-accent underline-offset-2 hover:underline cursor-pointer"
      onClick={(e) => {
        e.preventDefault();
        if (href) void window.api.app.openExternal(href);
      }}
    >
      {children}
    </a>
  ),
  code: ({ className, children }) => {
    const block = /language-/.test(className ?? '') || String(children).includes('\n');
    return block ? (
      <code className="font-mono text-xs text-text">{children}</code>
    ) : (
      <code className="rounded bg-bg-inset px-1 py-px font-mono text-[0.92em] text-text">{children}</code>
    );
  },
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-md border border-border-sub bg-bg-inset px-3 py-2 leading-relaxed">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-xs tabular">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border px-2 py-1 text-left font-medium text-text-dim whitespace-nowrap">
      {children}
    </th>
  ),
  td: ({ children }) => <td className="border-b border-border-sub px-2 py-1 whitespace-nowrap">{children}</td>,
  img: () => null,
};

export function Markdown({ children, className = '' }: { children: string; className?: string }) {
  return (
    <div className={`text-sm leading-relaxed text-text-dim break-words ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
