import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Renders couple-authored markdown from content/pages with the wedding prose styles. */
export function Markdown({ children, className = "" }: { children: string; className?: string }) {
  return (
    <div className={`prose-wedding ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          table: ({ node: _node, ...props }) => (
            <div className="table-wrap">
              <table {...props} />
            </div>
          ),
          a: ({ node: _node, href, ...props }) => {
            const external = typeof href === "string" && /^https?:\/\//.test(href);
            return <a href={href} {...props} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} />;
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
